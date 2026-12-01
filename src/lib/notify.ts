"use client";

import { useCallback, useEffect, useState } from "react";
import { env } from "@/lib/env";
import { detectPlatform, isStandalone } from "@/lib/pwa";

// New-message alerts in the browser: a short synthesised sound, the app-icon badge, and
// web-push (phone/desktop notifications while the app is closed; see public/sw.js).

// ---- Sound ----------------------------------------------------------------------------
// Browsers keep audio locked until the page has had a tap/keypress, so the context is
// resumed on the first gesture (initSoundUnlock, called once from ServiceWorker.tsx).

let ctx: AudioContext | null = null;
let lastPlayed = 0;

function audio(): AudioContext | null {
  if (ctx) return ctx;
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new AC();
  } catch {
    ctx = null;
  }
  return ctx;
}

export function initSoundUnlock() {
  const unlock = () => {
    const c = audio();
    if (c && c.state === "suspended") void c.resume().catch(() => {});
  };
  window.addEventListener("pointerdown", unlock, { capture: true, passive: true });
  window.addEventListener("keydown", unlock, { capture: true });
}

// "message": the two-note incoming-message chime. "soft": a quiet tick for a message in
// the chat that's already open.
export function playMessageSound(kind: "message" | "soft" = "message") {
  const c = audio();
  if (!c) return;
  if (c.state === "suspended") void c.resume().catch(() => {});
  const nowMs = performance.now();
  if (nowMs - lastPlayed < 700) return; // a burst of messages plays one sound
  lastPlayed = nowMs;

  const t = c.currentTime + 0.02;
  const notes: [number, number][] = kind === "message" ? [[880, 0], [1318.5, 0.12]] : [[1046.5, 0]];
  const vol = kind === "message" ? 0.25 : 0.08;
  for (const [freq, at] of notes) {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t + at);
    gain.gain.exponentialRampToValueAtTime(vol, t + at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.22);
    osc.connect(gain).connect(c.destination);
    osc.start(t + at);
    osc.stop(t + at + 0.25);
  }
}

// When the page is in the background and push is on, the system notification makes the
// sound — don't double it.
export function shouldPlayInPage(): boolean {
  return document.visibilityState === "visible" || !pushOn;
}

// ---- App-icon badge (installed app) ---------------------------------------------------
export function setAppBadge(count: number) {
  const nav = navigator as Navigator & {
    setAppBadge?: (n?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  try {
    if (count > 0) void nav.setAppBadge?.(count)?.catch(() => {});
    else void nav.clearAppBadge?.()?.catch(() => {});
  } catch {}
}

// ---- Web push -------------------------------------------------------------------------
//  unsupported   – browser can't, or push isn't configured (no VAPID key)
//  needs-install – iPhone/iPad: only an app added to the Home Screen can get notifications
//  default       – not asked yet → show a "Turn on notifications" button
//  granted / denied
export type PushStatus = "unsupported" | "needs-install" | "default" | "granted" | "denied";

let pushOn = false; // this device has a live subscription for the signed-in user
let synced = false;

function pushCapable(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export function pushStatus(): PushStatus {
  if (!env.vapidPublicKey()) return "unsupported";
  if (!pushCapable()) {
    const p = detectPlatform();
    return (p === "ios" || p === "ios-inapp") && !isStandalone() ? "needs-install" : "unsupported";
  }
  return Notification.permission as PushStatus;
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), 10_000));
  return Promise.race([navigator.serviceWorker.ready, timeout]);
}

// Make sure this device is subscribed and the server knows it belongs to the signed-in
// user (who may have changed since the last visit). Needs permission already granted.
async function subscribe(): Promise<boolean> {
  const reg = await registration();
  if (!reg) return false;
  const key = keyBytes(env.vapidPublicKey());
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    } catch (e) {
      // Subscribed earlier with a different key (keys were rotated): start over.
      if ((e as DOMException)?.name !== "InvalidStateError") throw e;
      await (await reg.pushManager.getSubscription())?.unsubscribe();
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    }
  }
  const res = await fetch("/api/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "subscribe", subscription: sub.toJSON() }),
  });
  pushOn = res.ok;
  return res.ok;
}

// Once per page load, if notifications were allowed before.
export async function syncPush(): Promise<void> {
  if (synced || pushStatus() !== "granted") return;
  synced = true;
  await subscribe().catch(() => {
    synced = false;
  });
}

// Must be called straight from a tap (browsers only show the permission prompt then).
export async function enablePush(): Promise<PushStatus> {
  if (pushStatus() !== "default" && pushStatus() !== "granted") return pushStatus();
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return perm as PushStatus;
  synced = true;
  await subscribe().catch(() => {});
  return "granted";
}

// Before signing out: this device must stop getting this account's notifications.
export async function disablePush(): Promise<void> {
  try {
    if (!pushCapable()) return;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await fetch("/api/push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "unsubscribe", endpoint: sub.endpoint }),
    }).catch(() => {});
    await sub.unsubscribe();
  } catch {
  } finally {
    pushOn = false;
    synced = false;
  }
}

export function usePush() {
  const [status, setStatus] = useState<PushStatus | null>(null); // null until mounted
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const s = pushStatus();
    setStatus(s);
    if (s === "granted") void syncPush();
  }, []);
  const enable = useCallback(async () => {
    setBusy(true);
    try {
      setStatus(await enablePush());
    } finally {
      setBusy(false);
    }
  }, []);
  return { status, busy, enable };
}
