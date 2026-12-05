import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ConversationStatus } from "@/lib/types";

export const runtime = "nodejs";

// Chats with any activity in a time window: GET /api/admin/activity?from=ISO&to=ISO
// Any message counts — the customer's, staff's or the bot's (a new customer's chat starts
// with the bot's welcome) — so "Today" lists every chat that was active today, not only
// the ones where the customer typed. The browser sends the window as India-time days.

export interface ActivityRow {
  conversationId: string;
  phone: string | null;
  name: string | null;
  status: ConversationStatus;
  messages: number; // all messages inside the window
  customerMessages: number; // of which sent by the customer
  firstAt: string;
  lastAt: string;
}

const MAX_DAYS = 400;
const MAX_ROWS = 50_000;
const PAGE = 1000;

const querySchema = z
  .object({ from: z.string().datetime(), to: z.string().datetime() })
  .refine((q) => Date.parse(q.to) > Date.parse(q.from), "`to` must be after `from`")
  .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= MAX_DAYS * 86_400_000, "Range too long");

export async function GET(req: Request) {
  const ctx = await requireAdmin();
  if (!ctx) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const params = Object.fromEntries(new URL(req.url).searchParams);
  const parsed = querySchema.safeParse(params);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid range" }, { status: 400 });
  }
  const { from, to } = parsed.data;
  const admin = createAdminClient();

  // 1) Messages in the window, aggregated per conversation.
  const agg = new Map<string, { messages: number; customerMessages: number; firstAt: string; lastAt: string }>();
  let truncated = false;
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await admin
      .from("messages")
      .select("conversation_id, created_at, sender_type")
      .gte("created_at", from)
      .lt("created_at", to)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }) // stable paging when timestamps tie
      .range(offset, offset + PAGE - 1);
    if (error) return NextResponse.json({ error: "Query failed" }, { status: 500 });
    for (const m of data) {
      const fromCustomer = m.sender_type === "user" ? 1 : 0;
      const a = agg.get(m.conversation_id);
      if (a) {
        a.messages++;
        a.customerMessages += fromCustomer;
        a.lastAt = m.created_at;
      } else {
        agg.set(m.conversation_id, { messages: 1, customerMessages: fromCustomer, firstAt: m.created_at, lastAt: m.created_at });
      }
    }
    if (data.length < PAGE) break;
    if (offset + PAGE >= MAX_ROWS) {
      truncated = true;
      break;
    }
  }

  // 2) Contact details for those conversations (chunked to keep the URL short).
  const ids = [...agg.keys()];
  const rows: ActivityRow[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    let q = admin
      .from("conversations")
      .select("id, status, profile:profiles!conversations_user_id_fkey(phone, display_name)")
      .in("id", ids.slice(i, i + 200));
    if (!ctx.isOwner) q = q.eq("assigned_admin", ctx.user.id); // agents: only their chats
    const { data, error } = await q
      .returns<{ id: string; status: ConversationStatus; profile: { phone: string | null; display_name: string | null } | null }[]>();
    if (error) return NextResponse.json({ error: "Query failed" }, { status: 500 });
    for (const c of data) {
      const a = agg.get(c.id)!;
      rows.push({
        conversationId: c.id,
        phone: c.profile?.phone ?? null,
        name: c.profile?.display_name ?? null,
        status: c.status,
        ...a,
      });
    }
  }
  rows.sort((a, b) => b.lastAt.localeCompare(a.lastAt));

  return NextResponse.json({ rows, truncated });
}
