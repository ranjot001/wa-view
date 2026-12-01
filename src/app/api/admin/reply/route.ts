import { after, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminReplySchema } from "@/lib/validation";
import { isOwnMediaUrl } from "@/lib/security";
import { insertMessageOnce } from "@/lib/messages";
import { notifyCustomer } from "@/lib/push";
import type { Conversation } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const [ctx, json] = await Promise.all([requireAdmin(), req.json().catch(() => null)]);
  if (!ctx) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const parsed = adminReplySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const { conversationId, body, mediaUrl, mediaType, clientId } = parsed.data;
  if (!body && !mediaUrl) {
    return NextResponse.json({ error: "Empty message" }, { status: 400 });
  }
  if (mediaUrl && (!mediaType || !isOwnMediaUrl(mediaUrl, conversationId))) {
    return NextResponse.json({ error: "Invalid attachment" }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: conv } = await admin
    .from("conversations")
    .select("id, status, assigned_admin, user_id")
    .eq("id", conversationId)
    .maybeSingle<Pick<Conversation, "id" | "status" | "assigned_admin" | "user_id">>();
  if (!conv) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  // Agents may only reply in chats assigned to them.
  if (!ctx.isOwner && conv.assigned_admin !== ctx.user.id) {
    return NextResponse.json({ error: "This chat isn't assigned to you" }, { status: 403 });
  }

  const { message, duplicate } = await insertMessageOnce(admin, {
    conversation_id: conversationId,
    sender_type: "admin",
    sender_id: ctx.user.id,
    body: body ?? null,
    media_url: mediaUrl ?? null,
    media_type: mediaType ?? null,
    client_id: clientId ?? null,
  });
  if (!message) return NextResponse.json({ error: "Could not send" }, { status: 500 });

  // Notify the customer's phone/desktop (after responding; skipped for retried sends).
  if (!duplicate) {
    after(() => notifyCustomer(conv.user_id, message).catch((e) => console.error("[api/admin/reply] push failed:", e)));
  }

  // Replying moves the chat to human mode. It's only assigned to the replier if nobody
  // has it yet — an admin dropping into an agent's chat doesn't take it away from them.
  if (conv.status !== "closed") {
    await admin
      .from("conversations")
      .update({ status: "human", assigned_admin: conv.assigned_admin ?? ctx.user.id })
      .eq("id", conversationId);
  }
  return NextResponse.json({ message });
}
