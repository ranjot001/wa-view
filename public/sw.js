// Service worker — enables PWA install and shows new-message notifications (web push).
// Network-first, no aggressive caching so chat content is always fresh.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});

// Safari (iPhone/iPad/Mac) revokes push permission from sites that receive a push
// without showing a notification, so on Apple browsers we always show it.
const ua = self.navigator.userAgent;
const APPLE = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua));

// Payload from src/lib/push.ts: { title, body, url, tag, scope }.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }

  event.waitUntil(
    (async () => {
      // The app is open on that screen: it plays its own sound and popup instead.
      const scope = data.scope || "/";
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const onScreen = wins.some(
        (w) => w.visibilityState === "visible" && new URL(w.url).pathname.startsWith(scope)
      );
      if (onScreen && !APPLE) return;

      await self.registration.showNotification(data.title || "New message", {
        body: data.body || "",
        tag: data.tag || undefined,
        renotify: !!data.tag, // buzz again when a newer message replaces the old one
        icon: "/icons/icon-192.png",
        vibrate: [120, 60, 120],
        data: { url: data.url || "/" },
      });
    })()
  );
});

// Tapping a notification opens that chat, reusing an open window when there is one.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin);
  const area = target.pathname.startsWith("/admin") ? "/admin" : "/chat";

  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const win = wins.find((w) => new URL(w.url).pathname.startsWith(area));
      if (win) {
        await win.focus();
        if (win.url !== target.href && "navigate" in win) await win.navigate(target.href).catch(() => {});
        return;
      }
      await self.clients.openWindow(target.href);
    })()
  );
});

// The browser rotated the subscription: re-register it for the signed-in user.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const sub =
        event.newSubscription ||
        (event.oldSubscription && (await self.registration.pushManager.subscribe(event.oldSubscription.options)));
      if (!sub) return;
      await fetch("/api/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "subscribe", subscription: sub.toJSON() }),
      });
    })().catch(() => {})
  );
});
