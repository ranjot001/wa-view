"use client";

import { useEffect, useState } from "react";

// Thin "Connecting…" strip shown while the live connection is down. Waits a moment
// before appearing so quick blips (switching networks) don't flash it.
export function ConnectionBar({ connected }: { connected: boolean }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (connected) return setShow(false);
    const t = setTimeout(() => setShow(true), 2500);
    return () => clearTimeout(t);
  }, [connected]);
  if (!show) return null;
  return (
    <div className="flex items-center justify-center gap-2 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800">
      <span className="h-3 w-3 animate-spin rounded-full border-2 border-amber-500 border-t-transparent" />
      Connecting… messages will appear when you&apos;re back online
    </div>
  );
}

// Small auto-hiding error toast (replaces blocking alert() popups).
export function Toast({ text, onDone }: { text: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!text) return;
    const t = setTimeout(onDone, 4000);
    return () => clearTimeout(t);
  }, [text, onDone]);
  if (!text) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4">
      <div className="rounded-full bg-neutral-900/90 px-4 py-2 text-sm text-white shadow-lg">{text}</div>
    </div>
  );
}
