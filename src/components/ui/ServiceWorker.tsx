"use client";

import { useEffect } from "react";
import { initPwaCapture } from "@/lib/pwa";
import { initSoundUnlock } from "@/lib/notify";

// Registers the PWA service worker (install + push notifications), starts capturing the
// install prompt early, and unlocks message sounds on the first tap.
export function ServiceWorker() {
  useEffect(() => {
    initPwaCapture();
    initSoundUnlock();
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(() => {});
    }
  }, []);
  return null;
}
