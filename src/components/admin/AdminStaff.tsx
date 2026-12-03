"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BackIcon } from "@/components/ui/Icons";
import type { StaffMember } from "@/lib/staff";
import type { StaffRole } from "@/lib/types";

const ROLE_HELP: Record<StaffRole, string> = {
  admin: "Sees every chat, assigns chats, manages staff and settings",
  agent: "Sees only the chats assigned to them",
};

export function AdminStaff({ initial, meId }: { initial: StaffMember[]; meId: string }) {
  const [staff, setStaff] = useState(initial);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "agent" as StaffRole, refCode: "" });
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [resetFor, setResetFor] = useState<string | null>(null);
  const [newPw, setNewPw] = useState("");

  async function call(method: "POST" | "PATCH" | "DELETE", body: unknown, okText: string) {
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/staff", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ ok: false, text: data.error || "Something went wrong" });
        return false;
      }
      if (data.staff) setStaff(data.staff);
      setMsg({ ok: true, text: okText });
      return true;
    } catch {
      setMsg({ ok: false, text: "Network problem — try again" });
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const ok = await call("POST", form, `${form.name} can now sign in at /admin with ${form.email}`);
    if (ok) setForm({ name: "", email: "", password: "", role: "agent", refCode: "" });
  }

  const label = "mb-1 block text-sm font-semibold text-neutral-700";
  const input =
    "w-full rounded-xl border border-neutral-200 bg-white px-3 py-2.5 text-[15px] text-neutral-900 outline-none focus:border-[var(--olive)]";

  return (
    <main className="min-h-dvh bg-[var(--cream-100)] text-neutral-900">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b bg-white px-4 py-3">
        <Link href="/admin/conversations" className="rounded-full p-1.5 hover:bg-neutral-100" aria-label="Back">
          <BackIcon className="h-5 w-5" />
        </Link>
        <h1 className="font-semibold">Staff</h1>
      </header>

      <div className="mx-auto grid max-w-5xl gap-6 p-4 md:grid-cols-2">
        {/* Add staff */}
        <form onSubmit={create} className="space-y-4 rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="text-lg font-bold">Add a staff login</h2>
          <div>
            <label className={label} htmlFor="s-name">Name</label>
            <input id="s-name" className={input} value={form.name} maxLength={40}
              onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Rahul" />
          </div>
          <div>
            <label className={label} htmlFor="s-email">Email (used to sign in)</label>
            <input id="s-email" type="email" autoComplete="off" className={input} value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="rahul@example.com" />
          </div>
          <div>
            <label className={label} htmlFor="s-pw">Password</label>
            <input id="s-pw" type="text" autoComplete="new-password" className={input} value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="At least 8 characters" />
            <p className="mt-1 text-xs text-neutral-500">Share it with them privately. You can reset it any time.</p>
          </div>
          <div>
            <label className={label} htmlFor="s-ref">Ad link name <span className="font-normal text-neutral-400">(optional)</span></label>
            <div className="flex items-center rounded-xl border border-neutral-200 bg-white focus-within:border-[var(--olive)]">
              <span className="pl-3 text-sm text-neutral-400">/r/</span>
              <input id="s-ref" className="w-full rounded-xl bg-transparent px-1 py-2.5 text-[15px] outline-none" value={form.refCode}
                onChange={(e) => setForm({ ...form, refCode: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") })}
                placeholder="made from the name if left empty" maxLength={30} />
            </div>
            <p className="mt-1 text-xs text-neutral-500">Customers who open this link are assigned to this person automatically.</p>
          </div>
          <div>
            <span className={label}>Role</span>
            <div className="grid gap-2 sm:grid-cols-2">
              {(["agent", "admin"] as StaffRole[]).map((r) => (
                <label key={r} className={`cursor-pointer rounded-xl border p-3 ${form.role === r ? "border-[var(--olive)] bg-[var(--olive-soft)]" : "border-neutral-200"}`}>
                  <input type="radio" name="role" className="sr-only" checked={form.role === r}
                    onChange={() => setForm({ ...form, role: r })} />
                  <span className="block font-semibold capitalize">{r}</span>
                  <span className="block text-xs text-neutral-500">{ROLE_HELP[r]}</span>
                </label>
              ))}
            </div>
          </div>
          <button disabled={saving} className="w-full rounded-xl btn-gold px-4 py-3 font-bold disabled:opacity-60">
            {saving ? "Saving…" : "Create login"}
          </button>
          {msg && (
            <p className={`rounded-lg px-3 py-2 text-sm ${msg.ok ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
              {msg.text}
            </p>
          )}
        </form>

        {/* Staff list */}
        <section className="rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="text-lg font-bold">Team ({staff.length})</h2>
          <p className="mt-1 text-sm text-neutral-500">
            Assign chats from the chat screen (“Assign to”), or give each person their ad link —
            customers who come through it are assigned to them automatically. You still see every chat.
            Add a Meta Pixel to a link to track that agent&apos;s ads (page views + Start Chat as a Lead).
          </p>
          <ul className="mt-4 divide-y">
            {staff.map((s) => (
              <li key={s.id} className="py-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--olive-soft)] font-semibold text-[var(--gold-700)]">
                    {s.name.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{s.name}{s.id === meId && " (you)"}</p>
                    <p className="truncate text-xs text-neutral-500">{s.email ?? "—"}</p>
                  </div>
                  <select
                    value={s.role}
                    disabled={saving || s.id === meId}
                    onChange={(e) => call("PATCH", { id: s.id, role: e.target.value }, `${s.name} is now ${e.target.value === "admin" ? "an admin" : "an agent"}`)}
                    className="rounded-lg border border-neutral-200 bg-white px-2 py-1.5 text-sm disabled:opacity-60"
                    aria-label={`Role for ${s.name}`}
                  >
                    <option value="agent">Agent</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
                <AgentLink
                  member={s}
                  disabled={saving}
                  onSave={(code) => call("PATCH", { id: s.id, refCode: code }, code ? `Link updated: /r/${code}` : "Link removed")}
                />
                {s.refCode && (
                  <AgentPixel
                    member={s}
                    disabled={saving}
                    onSave={(px) =>
                      call("PATCH", { id: s.id, metaPixelId: px }, px ? `Meta Pixel saved for /r/${s.refCode}` : "Meta Pixel removed")
                    }
                  />
                )}
                <div className="mt-2 flex flex-wrap gap-2 pl-[52px] text-sm">
                  {resetFor === s.id ? (
                    <>
                      <input
                        type="text"
                        value={newPw}
                        onChange={(e) => setNewPw(e.target.value)}
                        placeholder="New password (8+ chars)"
                        className="min-w-0 flex-1 rounded-lg border border-neutral-200 px-2 py-1"
                      />
                      <button
                        disabled={saving}
                        onClick={async () => {
                          if (await call("PATCH", { id: s.id, password: newPw }, `Password changed for ${s.name}`)) {
                            setResetFor(null);
                            setNewPw("");
                          }
                        }}
                        className="rounded-lg bg-[var(--wa-header)] px-3 py-1 text-white"
                      >
                        Save
                      </button>
                      <button onClick={() => setResetFor(null)} className="px-2 py-1 text-neutral-500">Cancel</button>
                    </>
                  ) : (
                    <>
                      <button onClick={() => { setResetFor(s.id); setNewPw(""); }} className="text-[var(--wa-header)] underline-offset-2 hover:underline">
                        Reset password
                      </button>
                      {s.id !== meId && (
                        <RemoveButton disabled={saving} name={s.name}
                          onConfirm={() => call("DELETE", { id: s.id }, `${s.name} no longer has access`)} />
                      )}
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}

// Two-step remove (no browser confirm() popup).
function RemoveButton({ name, onConfirm, disabled }: { name: string; onConfirm: () => void; disabled: boolean }) {
  const [armed, setArmed] = useState(false);
  if (!armed) {
    return (
      <button onClick={() => setArmed(true)} className="text-red-600 underline-offset-2 hover:underline">
        Remove
      </button>
    );
  }
  return (
    <span className="flex items-center gap-2">
      <span className="text-neutral-600">Remove {name}?</span>
      <button disabled={disabled} onClick={onConfirm} className="rounded-lg bg-red-600 px-3 py-1 text-white">Yes, remove</button>
      <button onClick={() => setArmed(false)} className="px-1 text-neutral-500">No</button>
    </span>
  );
}

// The member's ad link with copy + edit. Customers opening it are assigned to them.
function AgentLink({
  member,
  disabled,
  onSave,
}: {
  member: StaffMember;
  disabled: boolean;
  onSave: (code: string | null) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(member.refCode ?? "");
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const url = member.refCode ? `${origin}/r/${member.refCode}` : "";

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  }

  if (editing) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2 pl-[52px] text-sm">
        <span className="text-neutral-400">/r/</span>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
          maxLength={30}
          placeholder="e.g. rahul"
          className="min-w-0 flex-1 rounded-lg border border-neutral-200 px-2 py-1"
        />
        <button
          disabled={disabled}
          onClick={async () => {
            if (await onSave(value || null)) setEditing(false);
          }}
          className="rounded-lg bg-[var(--wa-header)] px-3 py-1 text-white"
        >
          Save
        </button>
        <button onClick={() => setEditing(false)} className="px-2 py-1 text-neutral-500">Cancel</button>
      </div>
    );
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 pl-[52px] text-sm">
      {member.refCode ? (
        <>
          <code className="min-w-0 max-w-full truncate rounded-md bg-neutral-100 px-2 py-1 text-[13px] text-neutral-700">
            {url || `/r/${member.refCode}`}
          </code>
          <button onClick={copy} className="rounded-lg border border-neutral-200 px-2.5 py-1 font-medium hover:bg-neutral-50">
            {copied ? "Copied ✓" : "Copy link"}
          </button>
        </>
      ) : (
        <span className="text-neutral-400">No ad link</span>
      )}
      <button
        onClick={() => {
          setValue(member.refCode ?? "");
          setEditing(true);
        }}
        className="text-[var(--wa-header)] underline-offset-2 hover:underline"
      >
        {member.refCode ? "Edit" : "Add link"}
      </button>
    </div>
  );
}

// The Meta Pixel for this member's ad link. Paste the pixel ID or Meta's whole pixel code.
function AgentPixel({
  member,
  disabled,
  onSave,
}: {
  member: StaffMember;
  disabled: boolean;
  onSave: (pixel: string | null) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");

  if (editing) {
    return (
      <div className="mt-2 space-y-2 pl-[52px] text-sm">
        <textarea
          value={value}
          onChange={(e) => setValue(e.target.value)}
          rows={3}
          autoFocus
          placeholder="Meta Pixel ID (e.g. 1664806912008704) or paste the whole <!-- Meta Pixel Code --> block"
          className="w-full rounded-lg border border-neutral-200 px-2 py-1.5 font-mono text-[12px]"
        />
        <div className="flex gap-2">
          <button
            disabled={disabled || !value.trim()}
            onClick={async () => {
              if (await onSave(value)) setEditing(false);
            }}
            className="rounded-lg bg-[var(--wa-header)] px-3 py-1 text-white disabled:opacity-60"
          >
            Save pixel
          </button>
          <button onClick={() => setEditing(false)} className="px-2 py-1 text-neutral-500">Cancel</button>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-2 pl-[52px] text-sm">
      <span className="text-neutral-500">Meta Pixel:</span>
      {member.metaPixelId ? (
        <code className="rounded-md bg-blue-50 px-2 py-0.5 text-[13px] text-blue-700">{member.metaPixelId}</code>
      ) : (
        <span className="text-neutral-400">none</span>
      )}
      <button
        onClick={() => {
          setValue(member.metaPixelId ?? "");
          setEditing(true);
        }}
        className="text-[var(--wa-header)] underline-offset-2 hover:underline"
      >
        {member.metaPixelId ? "Change" : "Add pixel"}
      </button>
      {member.metaPixelId && (
        <button disabled={disabled} onClick={() => onSave(null)} className="text-red-600 underline-offset-2 hover:underline">
          Remove
        </button>
      )}
    </div>
  );
}
