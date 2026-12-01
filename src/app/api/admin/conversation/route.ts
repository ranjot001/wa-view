import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Conversation, ConversationStatus } from "@/lib/types";

export const runtime = "nodejs";

const schema = z.discriminatedUnion("action", [
  z.object({ conversationId: z.string().uuid(), action: z.enum(["claim", "release", "close", "reopen"]) }),
  // Admins only: give the chat to a staff member (null = unassign).
  z.object({ conversationId: z.string().uuid(), action: z.literal("assign"), staffId: z.string().uuid().nullable() }),
  // Staff opened the chat: clear its unread badge and blue-tick the customer's messages.
  z.object({ conversationId: z.string().uuid(), action: z.literal("read") }),
]);

export async function POST(req: Request) {
  const [ctx, json] = await Promise.all([requireAdmin(), req.json().catch(() => null)]);
  if (!ctx) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const parsed = schema.safeParse(json);
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const body = parsed.data;

  const admin = createAdminClient();
  const { data: conv } = await admin
    .from("conversations")
    .select("id, status, assigned_admin")
    .eq("id", body.conversationId)
    .maybeSingle<Pick<Conversation, "id" | "status" | "assigned_admin">>();
  if (!conv) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  if (!ctx.isOwner && conv.assigned_admin !== ctx.user.id) {
    return NextResponse.json({ error: "This chat isn't assigned to you" }, { status: 403 });
  }

  if (body.action === "read") {
    const now = new Date().toISOString();
    await Promise.all([
      admin.from("conversations").update({ unread_count: 0 }).eq("id", body.conversationId).gt("unread_count", 0),
      admin
        .from("messages")
        .update({ read_at: now })
        .eq("conversation_id", body.conversationId)
        .eq("sender_type", "user")
        .is("read_at", null),
    ]);
    return NextResponse.json({ ok: true });
  }

  let patch: { status?: ConversationStatus; assigned_admin?: string | null };
  switch (body.action) {
    case "assign": {
      if (!ctx.isOwner) return NextResponse.json({ error: "Only admins can assign chats" }, { status: 403 });
      if (body.staffId) {
        const { data: staff } = await admin
          .from("profiles")
          .select("id")
          .eq("id", body.staffId)
          .eq("is_admin", true)
          .maybeSingle();
        if (!staff) return NextResponse.json({ error: "Unknown staff member" }, { status: 400 });
      }
      patch = { assigned_admin: body.staffId };
      // Assigning a chat that's waiting hands it to a person.
      if (body.staffId && (conv.status === "pending_human" || conv.status === "bot")) patch.status = "human";
      break;
    }
    case "claim":
      patch = { status: "human", assigned_admin: ctx.user.id };
      break;
    case "release":
      // Back to the bot. Agents keep the chat (they'd lose sight of it otherwise);
      // only an admin's release clears the assignment.
      patch = ctx.isOwner ? { status: "bot", assigned_admin: null } : { status: "bot" };
      break;
    case "close":
      patch = { status: "closed" };
      break;
    case "reopen":
      patch = { status: "bot" };
      break;
  }

  const { data: updated, error } = await admin
    .from("conversations")
    .update(patch)
    .eq("id", body.conversationId)
    .select("status, assigned_admin")
    .single<Pick<Conversation, "status" | "assigned_admin">>();
  if (error || !updated) return NextResponse.json({ error: "Update failed" }, { status: 500 });
  return NextResponse.json({ ok: true, status: updated.status, assignedAdmin: updated.assigned_admin });
}
