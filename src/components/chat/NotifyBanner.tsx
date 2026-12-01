"use client";

import { useEffect, useState } from "react";
import { BellIcon, CloseIcon } from "@/components/ui/Icons";
import { usePush } from "@/lib/notify";

const HIDE_KEY = "book:notify-banner-hidden";

// "Turn on notifications" strip under the chat header. Shown until the customer allows
// (or blocks) notifications. On iPhone it only appears inside the installed app — Safari
// can't notify a plain website, and the install banner above covers that step.
export function NotifyBanner() {
  const push = usePush();
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    try {
      setHidden(sessionStorage.getItem(HIDE_KEY) === "1");
    } catch {
      setHidden(false);
    }
  }, []);

  if (hidden || push.status !== "default") return null;

  function later() {
    setHidden(true);
    try {
      sessionStorage.setItem(HIDE_KEY, "1");
    } catch {}
  }

  return (
    <div className="flex items-center gap-3 border-b border-emerald-100 bg-emerald-50 px-3 py-2 md:px-4">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--wa-green)] text-white">
        <BellIcon className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-[14px] font-bold text-emerald-900 md:text-base">Turn on notifications</p>
        <p className="truncate text-xs text-emerald-800/80 md:text-sm">Get a sound &amp; alert when support replies</p>
      </div>
      <button
        onClick={push.enable}
        disabled={push.busy}
        className="shrink-0 rounded-full bg-[var(--wa-green)] px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-[var(--wa-green-deep)] disabled:opacity-60"
      >
        {push.busy ? "…" : "Allow"}
      </button>
      <button onClick={later} aria-label="Not now" className="shrink-0 rounded-full p-1 text-emerald-800/60 hover:bg-emerald-100">
        <CloseIcon className="h-4 w-4" />
      </button>
    </div>
  );
}
