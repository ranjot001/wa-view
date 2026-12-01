"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { uploadChatMedia } from "@/lib/upload";
import type { Conversation, ConversationStatus, Message, Profile } from "@/lib/types";
import type { StaffMember } from "@/lib/staff";
import { BackIcon } from "@/components/ui/Icons";
import { MessageList } from "@/components/chat/MessageList";
import { formatPhone } from "@/lib/format";
import { Composer } from "@/components/chat/Composer";
import { tempMessage, useRealtimeMessages, type UiMessage } from "@/components/chat/useRealtimeMessages";
import { ConnectionBar, Toast } from "@/components/chat/ConnectionBar";
import { newClientId, postJsonReliably } from "@/lib/net";

const STATUS_TEXT: Record<ConversationStatus, string> = {
  bot: "Handled by bot",
  pending_human: "Waiting for an agent",
  human: "With an agent",
  closed: "Closed",
};

export function AdminThread({
  conversation,
  customer,
  initialMessages,
  staffId,
  isOwner,
  staff,
}: {
  conversation: Conversation;
  customer: Profile | null;
  initialMessages: Message[];
  staffId: string;
  isOwner: boolean;
  staff: StaffMember[];
}) {
  const supabase = useMemo(() => createClient(), []);
  const { messages, status, setStatus, connected, addPending, failPending, retryPending, confirmPending } =
    useRealtimeMessages(supabase, conversation.id, initialMessages, conversation.status);
  const [assignedTo, setAssignedTo] = useState<string | null>(conversation.assigned_admin);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const clearToast = useCallback(() => setToast(null), []);
  const [outbox] = useState(() => new Map<string, Record<string, unknown>>());

  // Reading the chat clears its unread badge (for every staff member) and turns the
  // customer's ticks blue. Re-runs when a new customer message arrives while it's open,
  // and when the tab comes back to the front.
  const unreadHere = messages.some((m) => m.sender_type === "user" && !m.read_at && !m.pending);
  const lastCustomerMsg = [...messages].reverse().find((m) => m.sender_type === "user")?.id;
  const [initialUnread] = useState(conversation.unread_count > 0);
  useEffect(() => {
    if (!unreadHere && !initialUnread) return;
    let sent = false;
    const mark = () => {
      if (sent || document.visibilityState !== "visible") return;
      sent = true;
      fetch("/api/admin/conversation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: conversation.id, action: "read" }),
      }).catch(() => {});
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [conversation.id, unreadHere, lastCustomerMsg, initialUnread]);

  async function action(body: Record<string, unknown>) {
    try {
      const res = await postJsonReliably(
        "/api/admin/conversation",
        { conversationId: conversation.id, ...body },
        { attempts: 2 }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setToast(data.error || "Action failed");
      setStatus(data.status);
      setAssignedTo(data.assignedAdmin ?? null);
    } catch {
      setToast("Network problem — try again");
    }
  }

  async function deliver(tempId: string) {
    const payload = outbox.get(tempId);
    if (!payload) return;
    try {
      const res = await postJsonReliably("/api/admin/reply", { conversationId: conversation.id, ...payload });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        failPending(tempId);
        return setToast(data.error || "Could not send");
      }
      outbox.delete(tempId);
      if (data.message) {
        confirmPending(tempId, data.message as Message);
        if (status !== "closed") setStatus("human");
        setAssignedTo((cur) => cur ?? staffId);
      }
    } catch {
      failPending(tempId);
    }
  }

  function send(payload: Record<string, unknown>, preview: UiMessage) {
    outbox.set(preview.id, { ...payload, clientId: newClientId() });
    addPending(preview);
    void deliver(preview.id);
  }

  function retry(m: UiMessage) {
    retryPending(m.id);
    void deliver(m.id);
  }

  async function sendMedia(file: Blob) {
    setBusy(true);
    try {
      const { url, mediaType } = await uploadChatMedia(supabase, conversation.id, file);
      send({ mediaUrl: url, mediaType }, tempMessage(conversation.id, "admin", { body: null, media_url: url, media_type: mediaType }));
    } catch (e) {
      setToast(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  const assignee = staff.find((s) => s.id === assignedTo);
  const assignedText =
    assignedTo === staffId ? "Assigned to you" : assignee ? `Assigned to ${assignee.name}` : assignedTo ? "Assigned" : "Unassigned";

  return (
    <div className="mx-auto flex h-dvh max-w-2xl flex-col bg-white">
      <header className="flex items-center gap-3 bg-[var(--wa-header)] px-3 py-2.5 text-white">
        <Link href="/admin/conversations" className="p-1"><BackIcon className="h-5 w-5" /></Link>
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 font-semibold">
          {(customer?.phone ?? "?").slice(-2)}
        </div>
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate font-semibold">
            {customer?.display_name || formatPhone(customer?.phone) || "Unknown"}
          </p>
          <p className="truncate text-xs text-[var(--gold-300)]/80">
            {STATUS_TEXT[status]} · {assignedText}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
          {status !== "human" && status !== "closed" && (
            <HeaderBtn onClick={() => action({ action: "claim" })}>Take over</HeaderBtn>
          )}
          {status === "human" && (
            <HeaderBtn onClick={() => action({ action: "release" })}>Back to bot</HeaderBtn>
          )}
          {status === "closed" ? (
            <HeaderBtn onClick={() => action({ action: "reopen" })}>Reopen</HeaderBtn>
          ) : (
            <HeaderBtn onClick={() => action({ action: "close" })}>Close</HeaderBtn>
          )}
        </div>
      </header>

      {isOwner && (
        <div className="flex items-center gap-2 border-b bg-neutral-50 px-3 py-2 text-sm">
          <label htmlFor="assign" className="shrink-0 text-neutral-600">Assign to</label>
          <select
            id="assign"
            value={assignedTo ?? ""}
            onChange={(e) => action({ action: "assign", staffId: e.target.value || null })}
            className="min-w-0 flex-1 rounded-lg border border-neutral-300 bg-white px-2 py-1.5 text-neutral-800"
          >
            <option value="">— Unassigned —</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.id === staffId ? " (you)" : ""} · {s.role === "admin" ? "Admin" : "Agent"}
              </option>
            ))}
          </select>
        </div>
      )}

      <ConnectionBar connected={connected} />
      <MessageList messages={messages} mineSide="admin" onRetry={retry} />

      {status === "closed" ? (
        <div className="bg-[#f0f2f5] px-4 py-3 text-center text-sm text-neutral-500">
          This conversation is closed. Reopen it to reply.
        </div>
      ) : (
        <Composer
          onSendText={(body) => send({ body }, tempMessage(conversation.id, "admin", { body }))}
          onSendFile={sendMedia}
          onSendVoice={sendMedia}
          disabled={busy}
          placeholder="Reply as agent…"
        />
      )}
      <Toast text={toast} onDone={clearToast} />
    </div>
  );
}

function HeaderBtn({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="rounded-full bg-white/15 px-3 py-1.5 text-xs font-medium hover:bg-white/25"
    >
      {children}
    </button>
  );
}
