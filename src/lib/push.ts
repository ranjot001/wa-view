import webpush from "web-push";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { formatPhone } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import type { Message } from "@/lib/types";

// Web-push notifications. SERVER ONLY. Read by public/sw.js ("push" event).
export interface PushPayload {
  title: string;
  body: string;
  url: string; // opened when the notification is tapped
  tag: string; // a newer notification with the same tag replaces the older one
  // The service worker skips the notification when a page under this path is already on
  // screen; the open page plays its own sound and popup instead.
  scope: string;
}

let configured: boolean | null = null;
function ready(): boolean {
  if (configured === null) {
    const pub = env.vapidPublicKey();
    const priv = env.vapidPrivateKey();
    configured = !!pub && !!priv;
    if (configured) webpush.setVapidDetails(env.vapidSubject(), pub, priv);
  }
  return configured;
}

interface SubscriptionRow {
  endpoint: string;
  p256dh: string;
  auth: string;
}

// Sends to every device the users have turned notifications on for. Never throws.
export async function sendPush(userIds: string[], payload: PushPayload): Promise<void> {
  if (!ready() || userIds.length === 0) return;
  const admin = createAdminClient();
  const { data: subs } = await admin
    .from("push_subscriptions")
    .select("endpoint, p256dh, auth")
    .in("user_id", [...new Set(userIds)])
    .returns<SubscriptionRow[]>();
  if (!subs?.length) return;

  const body = JSON.stringify(payload);
  const gone: string[] = [];
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          body,
          { TTL: 60 * 60 * 24, urgency: "high", topic: topicFor(payload.tag) }
        );
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        // The browser dropped this subscription (uninstalled, permission revoked…).
        if (code === 404 || code === 410) gone.push(s.endpoint);
        else console.error("[push] send failed:", code ?? e);
      }
    })
  );
  if (gone.length) await admin.from("push_subscriptions").delete().in("endpoint", gone);
}

// Push services collapse queued messages that share a topic (max 32 url-safe chars),
// so a phone that was offline gets one notification per chat, not one per message.
function topicFor(tag: string): string {
  return tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);
}

function preview(m: Pick<Message, "body" | "media_type">): string {
  const text = m.body?.replace(/\s+/g, " ").trim();
  if (text) return text.length > 140 ? `${text.slice(0, 139)}…` : text;
  return m.media_type === "audio" ? "🎤 Voice message" : m.media_type === "image" ? "📷 Photo" : "📎 Attachment";
}

// Staff reply → the customer's phone/desktop.
export async function notifyCustomer(customerId: string, message: Pick<Message, "body" | "media_type">) {
  const { bookName } = await getSettings();
  await sendPush([customerId], {
    title: bookName,
    body: preview(message),
    url: "/chat",
    tag: "chat",
    scope: "/chat",
  });
}

// Customer message → every staff member who can see the chat: all admins, plus the
// agent it's assigned to (the same people who get the in-app popup).
export async function notifyStaff(conversationId: string, message: Pick<Message, "body" | "media_type">) {
  const admin = createAdminClient();
  const [{ data: conv }, { data: owners }] = await Promise.all([
    admin
      .from("conversations")
      .select("assigned_admin, unread_count, profile:profiles!conversations_user_id_fkey(phone, display_name)")
      .eq("id", conversationId)
      .maybeSingle<{
        assigned_admin: string | null;
        unread_count: number;
        profile: { phone: string | null; display_name: string | null } | null;
      }>(),
    admin
      .from("profiles")
      .select("id")
      .eq("is_admin", true)
      .or("staff_role.is.null,staff_role.eq.admin")
      .returns<{ id: string }[]>(),
  ]);
  if (!conv) return;
  const ids = (owners ?? []).map((o) => o.id);
  if (conv.assigned_admin) ids.push(conv.assigned_admin);

  const who = conv.profile?.display_name || formatPhone(conv.profile?.phone) || "Customer";
  const n = conv.unread_count;
  await sendPush(ids, {
    title: n > 1 ? `${who} (${n} messages)` : who,
    body: preview(message),
    url: `/admin/conversations/${conversationId}`,
    tag: `c-${conversationId}`,
    scope: "/admin",
  });
}
