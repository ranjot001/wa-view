import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit } from "@/lib/security";

export const runtime = "nodejs";

// Turn notifications on/off for this browser (customers and staff alike).
//   { action: "subscribe", subscription: PushSubscriptionJSON }
//   { action: "unsubscribe", endpoint }
const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("subscribe"),
    subscription: z.object({
      endpoint: z.string().url().startsWith("https://").max(1000),
      keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
    }),
  }),
  z.object({ action: z.literal("unsubscribe"), endpoint: z.string().max(1000) }),
]);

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
  if (!(await rateLimit(`push:${user.id}`, 20, 3600))) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const admin = createAdminClient();
  const body = parsed.data;
  if (body.action === "unsubscribe") {
    await admin.from("push_subscriptions").delete().eq("endpoint", body.endpoint).eq("user_id", user.id);
    return NextResponse.json({ ok: true });
  }

  // The endpoint identifies the device: if someone else used to be signed in here, the
  // device now belongs to this user and stops getting the previous user's notifications.
  const { error } = await admin.from("push_subscriptions").upsert(
    {
      endpoint: body.subscription.endpoint,
      user_id: user.id,
      p256dh: body.subscription.keys.p256dh,
      auth: body.subscription.keys.auth,
      user_agent: req.headers.get("user-agent")?.slice(0, 300) ?? null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "endpoint" }
  );
  if (error) return NextResponse.json({ error: "Could not save" }, { status: 500 });
  return NextResponse.json({ ok: true });
}
