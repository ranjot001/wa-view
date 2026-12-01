import { after, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { messageSchema } from "@/lib/validation";
import { env } from "@/lib/env";
import { generateBotReply, keywordHandoff } from "@/lib/ai/client";
import { isOwnMediaUrl, rateLimit } from "@/lib/security";
import type { Conversation, Message } from "@/lib/types";
import { insertMessageOnce } from "@/lib/messages";
import { notifyStaff } from "@/lib/push";

export const runtime = "nodejs";
// Room for the bot reply, which is generated after the response is sent.
export const maxDuration = 60;

export async function POST(req: Request) {
  const supabase = await createClient();
  const [
    {
      data: { user },
    },
    json,
  ] = await Promise.all([supabase.auth.getUser(), req.json().catch(() => null)]);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = messageSchema.safeParse(json);
  if (!parsed.success || !parsed.data.conversationId) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const { conversationId, body, mediaUrl, mediaType, replyTo, clientId } = parsed.data;
  if (!body && !mediaUrl) {
    return NextResponse.json({ error: "Empty message" }, { status: 400 });
  }
  if (mediaUrl && (!mediaType || !isOwnMediaUrl(mediaUrl, conversationId))) {
    return NextResponse.json({ error: "Invalid attachment" }, { status: 400 });
  }

  const admin = createAdminClient();

  // Independent checks run in parallel: rate limits (each message can trigger a paid
  // Claude call), conversation ownership (also enforced by RLS), and the quoted message.
  const [okMinute, okDay, { data: conversation }, quoted] = await Promise.all([
    rateLimit(`chat:min:${user.id}`, 12, 60),
    rateLimit(`chat:day:${user.id}`, 300, 86_400),
    supabase
      .from("conversations")
      .select("*")
      .eq("id", conversationId)
      .eq("user_id", user.id)
      .maybeSingle<Conversation>(),
    replyTo
      ? admin.from("messages").select("id").eq("id", replyTo).eq("conversation_id", conversationId).maybeSingle()
      : Promise.resolve({ data: true }),
  ]);
  if (!okMinute || !okDay) {
    return NextResponse.json(
      { error: "You're sending messages too fast — please wait a moment" },
      { status: 429 }
    );
  }
  if (!conversation) {
    return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  }
  if (conversation.status === "closed") {
    return NextResponse.json({ error: "This chat is closed" }, { status: 409 });
  }
  if (!quoted.data) return NextResponse.json({ error: "Invalid reply" }, { status: 400 });

  // Insert with the service role (customers have no direct write access); every field
  // has been validated above and sender is pinned to this user.
  const { message: userMessage, duplicate } = await insertMessageOnce(admin, {
    conversation_id: conversationId,
    sender_type: "user",
    sender_id: user.id,
    body: body ?? null,
    media_url: mediaUrl ?? null,
    media_type: mediaType ?? null,
    reply_to: replyTo ?? null,
    client_id: clientId ?? null,
  });
  if (!userMessage) {
    return NextResponse.json({ error: "Could not send message" }, { status: 500 });
  }

  // A retry of a message we already handled: don't trigger a second bot reply.
  if (duplicate) return NextResponse.json({ userMessage });

  // Phone/desktop notification for the staff who can see this chat (after responding).
  after(() => notifyStaff(conversationId, userMessage).catch((e) => console.error("[api/chat] push failed:", e)));

  // Only the bot auto-replies, and only while the conversation is in bot mode.
  if (conversation.status !== "bot") {
    return NextResponse.json({ userMessage });
  }

  // No AI configured: the welcome message was the automatic reply; queue for an agent.
  if (!env.hasAnthropicKey()) {
    await admin.from("conversations").update({ status: "pending_human" }).eq("id", conversationId);
    return NextResponse.json({ userMessage });
  }

  // Answer the customer immediately; the bot reply is generated after the response is
  // sent and reaches the chat over realtime (the client shows "typing…" meanwhile).
  after(() => replyAsBot(conversationId, body ?? "", userMessage));
  return NextResponse.json({ userMessage, botPending: true });
}

async function replyAsBot(conversationId: string, body: string, userMessage: Message) {
  const admin = createAdminClient();
  try {
    const { data: history } = await admin
      .from("messages")
      .select("*")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(24)
      .returns<Message[]>();

    const forcedHandoff = keywordHandoff(body);
    const result = await generateBotReply((history ?? [userMessage]).reverse());
    const handoff = result.handoff || forcedHandoff;

    await admin.from("messages").insert({
      conversation_id: conversationId,
      sender_type: "bot",
      sender_id: null,
      body: result.text,
    });
    if (handoff) {
      await admin.from("conversations").update({ status: "pending_human" }).eq("id", conversationId);
    }
  } catch (e) {
    console.error("[api/chat] bot reply failed:", e);
    // Fall back to a handoff so the user is never left hanging.
    await admin.from("messages").insert({
      conversation_id: conversationId,
      sender_type: "bot",
      body: "Thanks for your message! Let me connect you with a support agent.",
    });
    await admin.from("conversations").update({ status: "pending_human" }).eq("id", conversationId);
  }
}
