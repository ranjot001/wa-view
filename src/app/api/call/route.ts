import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin, staffCanAccess } from "@/lib/auth";
import { broadcast, rateLimit } from "@/lib/security";
import { LOBBY, agentLobby } from "@/lib/call/constants";
import { formatPhone } from "@/lib/format";

export const runtime = "nodejs";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("ring") }),
  z.object({ action: z.literal("cancel") }),
  z.object({ action: z.literal("decline"), conversationId: z.string().uuid() }),
]);

// Call signalling that must not come straight from the browser:
//  - ring / cancel (customer): the server picks the customer's own conversation and the
//    caller label, so a customer can't ring as someone else.
//  - decline (admin): tells the caller on their private call channel.
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const body = parsed.data;

  if (body.action === "decline") {
    const ctx = await requireAdmin();
    if (!ctx || !(await staffCanAccess(ctx, body.conversationId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    await broadcast(`call:${body.conversationId}`, "decline", { from: "agent" });
    return NextResponse.json({ ok: true });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Rings repeat every 3 s while waiting, so allow ~1 call's worth per minute plus slack.
  if (!(await rateLimit(`call:${user.id}`, 40, 60))) {
    return NextResponse.json({ error: "Too many calls — please wait" }, { status: 429 });
  }

  const admin = createAdminClient();
  const { data: conversation } = await admin
    .from("conversations")
    .select("id, status, assigned_admin, profile:profiles!conversations_user_id_fkey(phone, display_name)")
    .eq("user_id", user.id)
    .maybeSingle<{
      id: string;
      status: string;
      assigned_admin: string | null;
      profile: { phone: string | null; display_name: string | null } | null;
    }>();
  if (!conversation) return NextResponse.json({ error: "No conversation" }, { status: 404 });
  if (conversation.status === "closed" && body.action === "ring") {
    return NextResponse.json({ error: "This chat is closed" }, { status: 409 });
  }

  const label = conversation.profile?.display_name || formatPhone(conversation.profile?.phone) || "Customer";
  // Admins always hear it; the assigned agent (if any) too.
  const payload = { conversationId: conversation.id, label };
  await Promise.all([
    broadcast(LOBBY, body.action, payload),
    conversation.assigned_admin ? broadcast(agentLobby(conversation.assigned_admin), body.action, payload) : null,
  ]);
  return NextResponse.json({ ok: true });
}
