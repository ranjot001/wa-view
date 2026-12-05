import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit } from "@/lib/security";

export const runtime = "nodejs";

const schema = z.object({ conversationId: z.string().uuid() });

// The customer has the chat open: mark support's (staff + bot) messages as seen, which
// turns staff's single grey tick into blue double ticks (live, over realtime).
export async function POST(req: Request) {
  const supabase = await createClient();
  const [
    {
      data: { user },
    },
    json,
  ] = await Promise.all([supabase.auth.getUser(), req.json().catch(() => null)]);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = schema.safeParse(json);
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const { conversationId } = parsed.data;

  const [ok, { data: conv }] = await Promise.all([
    rateLimit(`chat:read:${user.id}`, 60, 60),
    supabase.from("conversations").select("id").eq("id", conversationId).eq("user_id", user.id).maybeSingle(),
  ]);
  if (!ok) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  if (!conv) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });

  const { error } = await createAdminClient()
    .from("messages")
    .update({ read_at: new Date().toISOString() })
    .eq("conversation_id", conversationId)
    .in("sender_type", ["admin", "bot"])
    .is("read_at", null);
  if (error) return NextResponse.json({ error: "Update failed" }, { status: 500 });
  return NextResponse.json({ ok: true });
}
