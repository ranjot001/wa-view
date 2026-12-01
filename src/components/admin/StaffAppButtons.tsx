"use client";

import { useState } from "react";
import { BellIcon, DownloadIcon } from "@/components/ui/Icons";
import { usePush } from "@/lib/notify";
import { promptInstall, usePwaInstall } from "@/lib/pwa";

// Inbox header: turn on phone/desktop notifications, and install the staff panel as an app.
export function StaffAppButtons() {
  const push = usePush();
  const pwa = usePwaInstall();
  const [hint, setHint] = useState<string | null>(null);

  const showHint = (text: string) => {
    setHint(text);
    setTimeout(() => setHint((h) => (h === text ? null : h)), 6000);
  };

  const canInstall = pwa.ready && !pwa.standalone && (pwa.canPrompt || pwa.platform === "ios");
  async function install() {
    if (pwa.canPrompt) {
      await promptInstall();
    } else {
      showHint("On iPhone: tap Share ⎋ then “Add to Home Screen”. Open the app from there and sign in once.");
    }
  }

  async function bell() {
    if (push.status === "default") return push.enable();
    if (push.status === "denied") return showHint("Notifications are blocked. Allow them for this site in your browser settings.");
    if (push.status === "needs-install") return showHint("On iPhone, notifications only work in the installed app — add it to your Home Screen first.");
    if (push.status === "granted") return showHint("Notifications are on for this device.");
  }

  const showBell = push.status && push.status !== "unsupported";
  const off = push.status === "default";

  return (
    <div className="relative flex items-center gap-2">
      {canInstall && (
        <button
          onClick={install}
          title="Install the staff app on this device"
          className="flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-sm text-white hover:bg-white/20"
        >
          <DownloadIcon className="h-4 w-4" />
          <span className="hidden sm:inline">Install app</span>
        </button>
      )}
      {showBell && (
        <button
          onClick={bell}
          disabled={push.busy}
          title={off ? "Turn on notifications" : "Notifications"}
          aria-label="Notifications"
          className={`relative flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm hover:bg-white/20 ${
            off ? "bg-[var(--gold-400)] font-semibold text-[var(--ink-900)] hover:bg-[var(--gold-300)]" : "bg-white/10 text-white"
          }`}
        >
          <BellIcon className="h-4 w-4" />
          {off && <span className="hidden sm:inline">Turn on alerts</span>}
          {push.status === "granted" && (
            <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--wa-header)] bg-[var(--wa-green)]" />
          )}
          {push.status === "denied" && (
            <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--wa-header)] bg-red-500" />
          )}
        </button>
      )}
      {hint && (
        <div className="absolute right-0 top-full z-20 mt-2 w-64 rounded-xl bg-neutral-900 px-3 py-2 text-xs leading-snug text-white shadow-xl">
          {hint}
        </div>
      )}
    </div>
  );
}
