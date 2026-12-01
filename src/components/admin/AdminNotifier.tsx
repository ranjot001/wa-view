"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { formatPhone } from "@/lib/format";
import { playMessageSound, shouldPlayInPage } from "@/lib/notify";
import type { Message } from "@/lib/types";

interface Alert {
  conversationId: string;
  name: string;
  digits: string; // avatar label
  count: number; // unread messages from this customer
  preview: string;
}

const MAX_ALERTS = 3;
const SHOW_MS = 7000;

function preview(m: Message): string {
  const text = m.body?.replace(/\s+/g, " ").trim();
  if (text) return text;
  return m.media_type === "audio" ? "🎤 Voice message" : m.media_type === "image" ? "📷 Photo" : "📎 Attachment";
}

// Mounted across the staff panel: when a customer sends a message, plays the message
// sound and pops a WhatsApp-style card (number, unread count, latest message). Tapping it
// opens the chat. RLS limits the feed to chats this person can see (agents: their own).
export function AdminNotifier() {
  const router = useRouter();
  const pathname = usePathname();
  const supabase = useMemo(() => createClient(), []);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const pathRef = useRef(pathname);
  pathRef.current = pathname;
  const [gen, setGen] = useState(0);

  function dismiss(id: string) {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setAlerts((prev) => prev.filter((a) => a.conversationId !== id));
  }

  function show(alert: Alert) {
    setAlerts((prev) => [alert, ...prev.filter((a) => a.conversationId !== alert.conversationId)].slice(0, MAX_ALERTS));
    clearTimeout(timers.current.get(alert.conversationId));
    timers.current.set(alert.conversationId, setTimeout(() => dismiss(alert.conversationId), SHOW_MS));
  }

  async function onCustomerMessage(m: Message) {
    // That chat is open on screen: a quiet tick, no popup (it gets marked read).
    if (pathRef.current === `/admin/conversations/${m.conversation_id}` && document.visibilityState === "visible") {
      playMessageSound("soft");
      return;
    }
    if (shouldPlayInPage()) playMessageSound("message");
    const { data } = await supabase
      .from("conversations")
      .select("unread_count, profile:profiles!conversations_user_id_fkey(phone, display_name)")
      .eq("id", m.conversation_id)
      .maybeSingle<{ unread_count: number; profile: { phone: string | null; display_name: string | null } | null }>();
    const phone = data?.profile?.phone ?? "";
    show({
      conversationId: m.conversation_id,
      name: data?.profile?.display_name || formatPhone(phone) || "Customer",
      digits: phone.replace(/\D/g, "").slice(-2) || "?",
      count: Math.max(1, data?.unread_count ?? 1),
      preview: preview(m),
    });
  }
  const handler = useRef(onCustomerMessage);
  handler.current = onCustomerMessage;

  useEffect(() => {
    let disposed = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const channel = supabase
      .channel("admin:alerts", { config: { private: true } })
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: "sender_type=eq.user" },
        (payload) => void handler.current(payload.new as Message)
      )
      .subscribe((state) => {
        if (disposed) return;
        if (state === "CHANNEL_ERROR" || state === "TIMED_OUT" || state === "CLOSED") {
          retry = setTimeout(() => !disposed && setGen((g) => g + 1), 3000);
        }
      });
    const wake = () => {
      if (document.visibilityState !== "visible") return;
      const ch = supabase.getChannels().find((c) => c.topic === "realtime:admin:alerts");
      if (!ch || ch.state !== "joined") setGen((g) => g + 1);
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      disposed = true;
      if (retry) clearTimeout(retry);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      supabase.removeChannel(channel);
    };
  }, [supabase, gen]);

  // Opening a chat clears its popup.
  useEffect(() => {
    const m = pathname.match(/^\/admin\/conversations\/([^/]+)$/);
    if (m) dismiss(m[1]);
  }, [pathname]);

  if (alerts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-2 z-[60] flex flex-col items-center gap-2 px-3 sm:inset-x-auto sm:right-4 sm:top-4 sm:items-end">
      {alerts.map((a) => (
        <div
          key={a.conversationId}
          role="status"
          className="pointer-events-auto flex w-full max-w-sm animate-[notify-in_.25s_ease-out] items-center gap-3 rounded-2xl border border-neutral-200 bg-white p-3 text-neutral-900 shadow-xl"
        >
          <button
            onClick={() => {
              dismiss(a.conversationId);
              router.push(`/admin/conversations/${a.conversationId}`);
            }}
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
          >
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--olive-soft)] font-semibold text-[var(--gold-700)]">
              {a.digits}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate font-semibold">{a.name}</p>
                <span className="shrink-0 text-xs font-medium text-[var(--wa-green)]">now</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-sm text-neutral-600">{a.preview}</p>
                <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[var(--wa-green)] px-1.5 text-[11px] font-bold text-white">
                  {a.count > 99 ? "99+" : a.count}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-neutral-400">
                {a.count === 1 ? "New message" : `${a.count} unread messages`} · tap to open
              </p>
            </div>
          </button>
          <button
            onClick={() => dismiss(a.conversationId)}
            aria-label="Dismiss"
            className="shrink-0 self-start rounded-full p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-600"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
