"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Conversation, ConversationStatus, Message } from "@/lib/types";

// A message as shown in the UI. Messages we've sent but the server hasn't confirmed yet
// carry `pending` ("sending" → replaced by the real row, or "failed" → tap to retry).
export interface UiMessage extends Message {
  pending?: "sending" | "failed";
}

const RESYNC_LIMIT = 100;
const BACKOFF_MS = [1000, 2000, 4000, 8000, 15000];

// Subscribes to new messages + conversation status for one conversation and keeps a
// de-duplicated, chronologically sorted list.
//
// Mobile networks drop websockets all the time (switching towers, Wi-Fi ↔ data, the phone
// sleeping). So: the channel re-subscribes with backoff whenever it fails, and every time
// it (re)connects, the tab becomes visible again, or the browser comes back online, we
// re-fetch the latest messages to fill in anything we missed while disconnected.
export function useRealtimeMessages(
  supabase: SupabaseClient,
  conversationId: string,
  initial: Message[],
  initialStatus: ConversationStatus,
  // Called for each message that arrives live (not for catch-up fetches), e.g. to play a sound.
  onLiveMessage?: (m: Message) => void
) {
  const [messages, setMessages] = useState<UiMessage[]>(initial);
  const [status, setStatus] = useState<ConversationStatus>(initialStatus);
  const [connected, setConnected] = useState(true);
  const [gen, setGen] = useState(0); // bump to force a fresh channel
  const onLive = useRef(onLiveMessage);
  onLive.current = onLiveMessage;

  const upsertMany = useCallback((rows: Message[]) => {
    if (rows.length === 0) return;
    setMessages((prev) => {
      const byId = new Map(prev.map((m) => [m.id, m]));
      for (const r of rows) byId.set(r.id, { ...byId.get(r.id), ...r, pending: undefined });
      return [...byId.values()].sort((a, b) => a.created_at.localeCompare(b.created_at));
    });
  }, []);
  const upsert = useCallback((m: Message) => upsertMany([m]), [upsertMany]);

  // Optimistic sends.
  const addPending = useCallback((m: UiMessage) => {
    setMessages((prev) => [...prev, { ...m, pending: "sending" }]);
  }, []);
  const failPending = useCallback((tempId: string) => {
    setMessages((prev) => prev.map((m) => (m.id === tempId ? { ...m, pending: "failed" } : m)));
  }, []);
  const retryPending = useCallback((tempId: string) => {
    setMessages((prev) => prev.map((m) => (m.id === tempId ? { ...m, pending: "sending" } : m)));
  }, []);
  // Swap the temporary bubble for the server's row (which may already have arrived via realtime).
  const confirmPending = useCallback((tempId: string, real: Message) => {
    setMessages((prev) => {
      const rest = prev.filter((m) => m.id !== tempId && m.id !== real.id);
      return [...rest, real].sort((a, b) => a.created_at.localeCompare(b.created_at));
    });
  }, []);

  const resync = useCallback(async () => {
    const [{ data: rows }, { data: conv }] = await Promise.all([
      supabase
        .from("messages")
        .select("*")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .limit(RESYNC_LIMIT)
        .returns<Message[]>(),
      supabase.from("conversations").select("status").eq("id", conversationId).maybeSingle<{ status: ConversationStatus }>(),
    ]);
    if (rows) upsertMany(rows);
    if (conv) setStatus(conv.status);
  }, [supabase, conversationId, upsertMany]);

  const attempt = useRef(0);
  useEffect(() => {
    let disposed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const channel = supabase
      .channel(`conv:${conversationId}`, { config: { private: true } })
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `conversation_id=eq.${conversationId}` },
        (payload) => {
          upsert(payload.new as Message);
          onLive.current?.(payload.new as Message);
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "messages", filter: `conversation_id=eq.${conversationId}` },
        (payload) => upsert(payload.new as Message)
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "conversations", filter: `id=eq.${conversationId}` },
        (payload) => setStatus((payload.new as Conversation).status)
      )
      .subscribe((state) => {
        if (disposed) return;
        if (state === "SUBSCRIBED") {
          const wasReconnect = attempt.current > 0 || gen > 0;
          attempt.current = 0;
          setConnected(true);
          if (wasReconnect) void resync();
        } else if (state === "CHANNEL_ERROR" || state === "TIMED_OUT" || state === "CLOSED") {
          setConnected(false);
          const delay = BACKOFF_MS[Math.min(attempt.current, BACKOFF_MS.length - 1)];
          attempt.current++;
          retryTimer = setTimeout(() => !disposed && setGen((g) => g + 1), delay);
        }
      });

    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, gen]);

  // Coming back to the app / getting network back: catch up, and reconnect if needed.
  useEffect(() => {
    const wake = () => {
      if (document.visibilityState !== "visible") return;
      void resync();
      const ch = supabase.getChannels().find((c) => c.topic === `realtime:conv:${conversationId}`);
      if (!ch || ch.state !== "joined") setGen((g) => g + 1);
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    window.addEventListener("focus", wake);
    const offline = () => setConnected(false);
    window.addEventListener("offline", offline);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener("focus", wake);
      window.removeEventListener("offline", offline);
    };
  }, [supabase, conversationId, resync]);

  return {
    messages,
    upsert,
    status,
    setStatus,
    connected,
    addPending,
    failPending,
    retryPending,
    confirmPending,
  };
}

let tempSeq = 0;
export function tempMessage(
  conversationId: string,
  sender: Message["sender_type"],
  fields: Pick<Message, "body"> & Partial<Pick<Message, "media_url" | "media_type">>
): UiMessage {
  return {
    id: `tmp-${Date.now()}-${++tempSeq}`,
    conversation_id: conversationId,
    sender_type: sender,
    sender_id: null,
    body: fields.body,
    media_url: fields.media_url ?? null,
    media_type: fields.media_type ?? null,
    reply_to: null,
    created_at: new Date().toISOString(),
    read_at: null,
    pending: "sending",
  };
}
