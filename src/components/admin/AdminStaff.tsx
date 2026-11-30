"use client";

import Link from "next/link";
import { useState } from "react";
import { BackIcon } from "@/components/ui/Icons";
import type { StaffMember } from "@/lib/staff";
import type { StaffRole } from "@/lib/types";

const ROLE_HELP: Record<StaffRole, string> = {
  admin: "Sees every chat, assigns chats, manages staff and settings",
  agent: "Sees only the chats assigned to them",
};

export function AdminStaff({ initial, meId }: { initial: StaffMember[]; meId: string }) {
  const [staff, setStaff] = useState(initial);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "agent" as StaffRole });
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
    if (ok) setForm({ name: "", email: "", password: "", role: "agent" });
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
            Assign chats from the chat screen (“Assign to”). Agents only see what you give them.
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
