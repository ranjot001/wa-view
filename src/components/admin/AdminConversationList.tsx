"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Conversation, ConversationStatus, ConversationWithProfile } from "@/lib/types";
import { dayLabel, formatPhone, formatTime } from "@/lib/format";
import { LocalTime, useMounted } from "@/components/ui/LocalTime";
import { SignOutButton } from "./SignOutButton";
import { StaffAppButtons } from "./StaffAppButtons";
import { setAppBadge } from "@/lib/notify";
import type { StaffMember } from "@/lib/staff";
import type { ActivityRow } from "@/app/api/admin/activity/route";
import {
  downloadCsv,
  presetRange,
  rangeLabel,
  rangeSlug,
  toInputDate,
  type RangePreset,
} from "@/lib/dateRange";

const STATUS_META: Record<ConversationStatus, { label: string; cls: string }> = {
  pending_human: { label: "Needs agent", cls: "bg-amber-100 text-amber-800" },
  human: { label: "With agent", cls: "bg-emerald-100 text-emerald-800" },
  bot: { label: "Bot", cls: "bg-neutral-200 text-neutral-700" },
  closed: { label: "Closed", cls: "bg-neutral-100 text-neutral-400" },
};

type Filter = ConversationStatus | "all" | "unread" | "mine" | "unassigned";
const OWNER_FILTERS: Filter[] = ["all", "unread", "mine", "unassigned", "pending_human", "human", "bot", "closed"];
const AGENT_FILTERS: Filter[] = ["all", "unread", "pending_human", "human", "bot", "closed"];
const FILTER_LABEL: Record<"all" | "unread" | "mine" | "unassigned", string> = {
  all: "All",
  unread: "Unread",
  mine: "Mine",
  unassigned: "Unassigned",
};

const PRESETS: { key: RangePreset; label: string }[] = [
  { key: "any", label: "Any time" },
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "7d", label: "Last 7 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "custom", label: "Pick dates" },
];

// "2026-11-28 14:05" in India time — Excel/Sheets read this as a date-time.
function csvTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return `${toInputDate(d)} ${formatTime(iso)}`;
}

export function AdminConversationList({
  initial,
  adminName,
  adminId,
  isOwner,
  staff,
}: {
  initial: ConversationWithProfile[];
  adminName: string;
  adminId: string;
  isOwner: boolean;
  staff: StaffMember[];
}) {
  const staffName = useMemo(() => new Map(staff.map((s) => [s.id, s.name])), [staff]);
  const FILTERS = isOwner ? OWNER_FILTERS : AGENT_FILTERS;
  const supabase = useMemo(() => createClient(), []);
  const [list, setList] = useState(initial);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");

  // Date filter: which customers messaged in a given window.
  const [preset, setPreset] = useState<RangePreset>("any");
  const [customFrom, setCustomFrom] = useState(() => toInputDate(new Date()));
  const [customTo, setCustomTo] = useState(() => toInputDate(new Date()));
  const [activity, setActivity] = useState<Map<string, ActivityRow> | null>(null);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState<string | null>(null);
  // The India date right now. Re-checked every minute (and when the app comes back to the
  // front) so "Today" rolls over at midnight IST even if the inbox was left open overnight.
  const [today, setToday] = useState(() => toInputDate(new Date()));
  useEffect(() => {
    const check = () => setToday(toInputDate(new Date()));
    const t = setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  const range = useMemo(
    () => presetRange(preset, customFrom, customTo),
    // `today` isn't read here, but a new day must recompute "Today"/"Yesterday"/"Last 7 days".
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [preset, customFrom, customTo, today]
  );
  const reqId = useRef(0);
  const listRef = useRef(list);
  listRef.current = list;
  const [gen, setGen] = useState(0); // bump to rebuild the realtime channel

  // A chat we haven't seen (new, or just assigned to this agent): fetch it with its profile.
  async function loadProfile(conversationId: string) {
    const { data } = await supabase
      .from("conversations")
      .select("*, profile:profiles!conversations_user_id_fkey(id,phone,display_name)")
      .eq("id", conversationId)
      .maybeSingle<ConversationWithProfile>();
    if (data) setList((prev) => prev.map((c) => (c.id === data.id ? { ...c, profile: data.profile } : c)));
  }

  // Full refresh: after reconnecting or returning to the tab, so nothing is stale.
  const refresh = useCallback(async () => {
    let q = supabase
      .from("conversations")
      .select("*, profile:profiles!conversations_user_id_fkey(id,phone,display_name)")
      .order("last_message_at", { ascending: false, nullsFirst: false });
    if (!isOwner) q = q.eq("assigned_admin", adminId);
    const { data } = await q.returns<ConversationWithProfile[]>();
    if (data) setList(data);
  }, [supabase, isOwner, adminId]);

  useEffect(() => {
    const wake = () => {
      if (document.visibilityState !== "visible") return;
      void refresh();
      const ch = supabase.getChannels().find((c) => c.topic === "realtime:admin:conversations");
      if (!ch || ch.state !== "joined") setGen((g) => g + 1);
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [supabase, refresh]);

  useEffect(() => {
    let disposed = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const channel = supabase
      .channel("admin:conversations", { config: { private: true } })
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "conversations" },
        (payload) => {
          const row = payload.new as Conversation;
          if (!isOwner && row.assigned_admin !== adminId) {
            setList((prev) => prev.filter((c) => c.id !== row.id));
            return;
          }
          if (!listRef.current.some((c) => c.id === row.id)) void loadProfile(row.id);
          setList((prev) => {
            const existing = prev.find((c) => c.id === row.id);
            const merged: ConversationWithProfile = existing
              ? { ...existing, ...row }
              : { ...row, profile: null };
            const rest = prev.filter((c) => c.id !== row.id);
            return [merged, ...rest].sort((a, b) =>
              (b.last_message_at ?? "").localeCompare(a.last_message_at ?? "")
            );
          });
        }
      )
      .subscribe((state) => {
        if (disposed) return;
        if (state === "SUBSCRIBED" && gen > 0) void refresh();
        if (state === "CHANNEL_ERROR" || state === "TIMED_OUT" || state === "CLOSED") {
          retry = setTimeout(() => !disposed && setGen((g) => g + 1), 3000);
        }
      });
    return () => {
      disposed = true;
      if (retry) clearTimeout(retry);
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, gen]);

  // Load activity for the selected range. While the range includes "now", refresh it
  // (debounced) whenever the inbox updates in realtime so today's counts stay current.
  const rangeKey = range ? `${range.from.toISOString()}|${range.to.toISOString()}` : "";
  const isLive = !!range && range.to.getTime() > Date.now();
  const liveTick = isLive ? list : null;
  useEffect(() => {
    if (!range) {
      setActivity(null);
      setActivityError(null);
      return;
    }
    const id = ++reqId.current;
    const t = setTimeout(async () => {
      setActivityLoading(true);
      try {
        const qs = new URLSearchParams({ from: range.from.toISOString(), to: range.to.toISOString() });
        const res = await fetch(`/api/admin/activity?${qs}`, { cache: "no-store" });
        const json = await res.json();
        if (id !== reqId.current) return;
        if (!res.ok) throw new Error(json.error || "Failed to load");
        setActivity(new Map((json.rows as ActivityRow[]).map((r) => [r.conversationId, r])));
        setActivityError(json.truncated ? "Very large range — showing the first 50,000 messages." : null);
      } catch (e) {
        if (id === reqId.current) setActivityError(e instanceof Error ? e.message : "Failed to load");
      } finally {
        if (id === reqId.current) setActivityLoading(false);
      }
    }, activity ? 800 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeKey, liveTick]);

  const q = query.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, "");
  const shown = list.filter((c) => {
    if (filter === "unread") {
      if (!c.unread_count) return false;
    } else if (filter === "mine") {
      if (c.assigned_admin !== adminId) return false;
    } else if (filter === "unassigned") {
      if (c.assigned_admin) return false;
    } else if (filter !== "all" && c.status !== filter) {
      return false;
    }
    if (range && !activity?.has(c.id)) return false;
    if (!q) return true;
    const phone = (c.profile?.phone ?? "").replace(/\D/g, "");
    const name = (c.profile?.display_name ?? "").toLowerCase();
    return (qDigits !== "" && phone.includes(qDigits)) || name.includes(q);
  });
  const waiting = list.filter((c) => c.status === "pending_human").length;
  const unreadChats = list.filter((c) => c.unread_count > 0).length;

  // WhatsApp-style "(3) Support Inbox" tab title and app-icon badge: chats with unread messages.
  useEffect(() => {
    document.title = unreadChats > 0 ? `(${unreadChats}) Support Inbox` : "Support Inbox";
    setAppBadge(unreadChats);
  }, [unreadChats]);
  const rangeMsgs = range ? shown.reduce((n, c) => n + (activity?.get(c.id)?.messages ?? 0), 0) : 0;

  // Export exactly what's on screen (date range + status filter + search).
  function exportCsv() {
    const name = (c: ConversationWithProfile) => c.profile?.display_name ?? "";
    const phone = (c: ConversationWithProfile) => formatPhone(c.profile?.phone);
    const owner = (c: ConversationWithProfile) =>
      c.assigned_admin ? staffName.get(c.assigned_admin) ?? "Staff" : "Unassigned";
    if (range && activity) {
      downloadCsv(
        `contacts_${rangeSlug(range)}.csv`,
        ["Name", "Phone", "Messages", "From customer", "First message", "Last message", "Status", "Assigned to", "Came from link"],
        shown.map((c) => {
          const a = activity.get(c.id)!;
          return [name(c), phone(c), a.messages, a.customerMessages, csvTime(a.firstAt), csvTime(a.lastAt), STATUS_META[c.status].label, owner(c), c.ref_code ?? ""];
        })
      );
    } else {
      downloadCsv(
        `contacts_all_${toInputDate(new Date())}.csv`,
        ["Name", "Phone", "Last activity", "Status", "Assigned to", "Came from link"],
        shown.map((c) => [name(c), phone(c), csvTime(c.last_message_at), STATUS_META[c.status].label, owner(c), c.ref_code ?? ""])
      );
    }
  }

  return (
    <main className="mx-auto min-h-dvh max-w-2xl bg-white text-neutral-900">
      <header className="sticky top-0 z-10 flex items-center justify-between bg-[var(--wa-header)] px-4 py-3 text-white">
        <div>
          <h1 className="font-semibold">Support Inbox</h1>
          <p className="text-xs text-[var(--gold-300)]/80">
            {adminName} · {isOwner ? "Admin" : "Agent"}
            {waiting > 0 && ` · ${waiting} waiting for an agent`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StaffAppButtons />
          {isOwner && (
            <>
              <Link
                href="/admin/staff"
                className="rounded-lg bg-white/10 px-3 py-1.5 text-sm text-white hover:bg-white/20"
              >
                Staff
              </Link>
              <Link
                href="/admin/settings"
                className="rounded-lg bg-white/10 px-3 py-1.5 text-sm text-white hover:bg-white/20"
              >
                Settings
              </Link>
            </>
          )}
          <SignOutButton />
        </div>
      </header>

      <div className="border-b px-3 pt-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by number or name"
          className="w-full rounded-full bg-neutral-100 px-4 py-2 text-sm text-neutral-800 outline-none placeholder:text-neutral-400"
        />
      </div>
      <div className="flex gap-2 overflow-x-auto border-b px-3 py-2">
        {FILTERS.map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`whitespace-nowrap rounded-full px-3 py-1 text-sm ${
              filter === f ? "bg-[var(--wa-header)] text-white" : "bg-neutral-100 text-neutral-600"
            }`}
          >
            {f === "all" || f === "unread" || f === "mine" || f === "unassigned" ? FILTER_LABEL[f] : STATUS_META[f].label}
            {f === "unread" && unreadChats > 0 && (
              <span className="ml-1.5 rounded-full bg-[var(--wa-green)] px-1.5 text-[11px] font-bold text-white">{unreadChats}</span>
            )}
          </button>
        ))}
      </div>

      {/* Date filter + export */}
      <div className="border-b px-3 py-2">
        <div className="flex gap-2 overflow-x-auto">
          {PRESETS.map((p) => (
            <button
              key={p.key}
              onClick={() => setPreset(p.key)}
              className={`whitespace-nowrap rounded-full border px-3 py-1 text-sm ${
                preset === p.key
                  ? "border-[var(--wa-header)] bg-[var(--olive-soft)] font-semibold text-[var(--wa-header)]"
                  : "border-neutral-200 text-neutral-600"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        {preset === "custom" && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-neutral-600">
            <label className="flex items-center gap-1.5">
              From
              <input
                type="date"
                value={customFrom}
                max={today}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="rounded-lg border border-neutral-200 px-2 py-1 text-neutral-800"
              />
            </label>
            <label className="flex items-center gap-1.5">
              To
              <input
                type="date"
                value={customTo}
                max={today}
                onChange={(e) => setCustomTo(e.target.value)}
                className="rounded-lg border border-neutral-200 px-2 py-1 text-neutral-800"
              />
            </label>
          </div>
        )}
        <div className="mt-2 flex items-center justify-between gap-3">
          <p className="min-w-0 text-sm text-neutral-600">
            {range ? (
              activityLoading && !activity ? (
                "Loading…"
              ) : (
                <>
                  <b className="text-neutral-900">{shown.length}</b> {shown.length === 1 ? "customer" : "customers"} ·{" "}
                  <b className="text-neutral-900">{rangeMsgs}</b> {rangeMsgs === 1 ? "message" : "messages"}
                  <span className="block truncate text-xs text-neutral-400">{rangeLabel(range)}</span>
                </>
              )
            ) : (
              <>
                <b className="text-neutral-900">{shown.length}</b> {shown.length === 1 ? "contact" : "contacts"}
              </>
            )}
          </p>
          <button
            onClick={exportCsv}
            disabled={shown.length === 0 || (!!range && !activity)}
            className="shrink-0 rounded-lg bg-[var(--wa-header)] px-3 py-1.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-40"
          >
            Export CSV
          </button>
        </div>
        {activityError && <p className="mt-1 text-xs text-red-600">{activityError}</p>}
      </div>

      <ul className="divide-y">
        {shown.length === 0 && (
          <li className="px-4 py-10 text-center text-sm text-neutral-400">
            {range ? "No chats in this period." : filter === "unread" ? "All caught up — no unread chats." : "No conversations."}
          </li>
        )}
        {shown.map((c) => {
          const meta = STATUS_META[c.status];
          const unread = c.unread_count > 0;
          const act = range ? activity?.get(c.id) : undefined;
          return (
            <li key={c.id}>
              <Link
                href={`/admin/conversations/${c.id}`}
                className={`flex items-center gap-3 px-4 py-3 hover:bg-neutral-50 ${unread ? "bg-emerald-50/40" : ""}`}
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--olive-soft)] font-semibold text-[var(--gold-700)]">
                  {(c.profile?.phone ?? "?").slice(-2)}
                </div>
                <div className="min-w-0 flex-1">
                  {/* Name ........ time */}
                  <div className="flex items-baseline justify-between gap-2">
                    <p className={`truncate text-neutral-800 ${unread ? "font-semibold" : "font-medium"}`}>
                      {c.profile?.display_name || formatPhone(c.profile?.phone) || "Unknown"}
                    </p>
                    {c.last_message_at && (
                      <span className={`shrink-0 text-xs ${unread ? "font-semibold text-[var(--wa-green-deep)]" : "text-neutral-400"}`}>
                        <LastTime iso={c.last_message_at} />
                      </span>
                    )}
                  </div>
                  {/* Latest message ........ unread badge */}
                  <div className="mt-0.5 flex items-center justify-between gap-2">
                    <p className={`truncate text-sm ${unread ? "font-medium text-neutral-800" : "text-neutral-500"}`}>
                      {c.last_message_preview ? (
                        <>
                          {c.last_message_sender === "admin" && <span className="text-neutral-400">You: </span>}
                          {c.last_message_sender === "bot" && <span className="text-neutral-400">Bot: </span>}
                          {c.last_message_preview}
                        </>
                      ) : c.last_message_at ? (
                        <>Last activity <LocalTime iso={c.last_message_at} /></>
                      ) : (
                        "No messages yet"
                      )}
                    </p>
                    {unread && (
                      <span
                        className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[var(--wa-green)] px-1.5 text-[11px] font-bold text-white"
                        title={`${c.unread_count} unread`}
                      >
                        {c.unread_count > 99 ? "99+" : c.unread_count}
                      </span>
                    )}
                  </div>
                  {/* Status · ad link · assignee (+ messages in the picked date range) */}
                  <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-[11px]">
                    <span className={`rounded-full px-2 py-0.5 font-medium ${meta.cls}`}>{meta.label}</span>
                    {c.ref_code && (
                      <span className="max-w-[120px] truncate rounded bg-sky-50 px-1.5 text-sky-700" title="Came in through this ad link">
                        🔗 {c.ref_code}
                      </span>
                    )}
                    {isOwner && (
                      <span className="max-w-[120px] truncate text-neutral-500">
                        {c.assigned_admin
                          ? c.assigned_admin === adminId
                            ? "👤 You"
                            : `👤 ${staffName.get(c.assigned_admin) ?? "Agent"}`
                          : "Unassigned"}
                      </span>
                    )}
                    {act && (
                      <span className="text-neutral-500">
                        · {act.messages} msg{act.messages === 1 ? "" : "s"} in range, last{" "}
                        {range!.to.getTime() - range!.from.getTime() > 86_400_000 && (
                          <><LocalTime iso={act.lastAt} as="day" />{" "}</>
                        )}
                        <LocalTime iso={act.lastAt} />
                      </span>
                    )}
                  </div>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </main>
  );
}

// WhatsApp list time: "14:05" today, then "Yesterday", then the date (India time).
function LastTime({ iso }: { iso: string }) {
  const mounted = useMounted();
  if (!mounted) return <time dateTime={iso} />;
  const day = dayLabel(iso);
  return <time dateTime={iso}>{day === "Today" ? formatTime(iso) : day}</time>;
}
