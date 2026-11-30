import { createAdminClient } from "@/lib/supabase/admin";
import { getSettings, renderWelcome } from "@/lib/settings";
import type { Conversation } from "@/lib/types";

// Creates the customer's single conversation (plus the welcome message) exactly once.
// Right after login the page is often requested twice at the same moment, so two
// requests can race here: only one insert wins (unique user_id); the loser reads the
// winner's row back. Uses the service role — customers can't write tables directly.
export async function ensureConversation(
  userId: string,
  extra: { assigned_admin?: string; ref_code?: string } = {}
): Promise<Conversation | null> {
  const admin = createAdminClient();
  const { data: created, error } = await admin
    .from("conversations")
    .insert({ user_id: userId, status: "bot", ...extra })
    .select("*")
    .maybeSingle<Conversation>();

  if (created) {
    const welcome = renderWelcome(await getSettings());
    const { error: msgErr } = await admin
      .from("messages")
      .insert({ conversation_id: created.id, sender_type: "bot", body: welcome });
    if (msgErr) console.error("[chat] welcome message failed:", msgErr.message);
    return created;
  }
  if (error && error.code !== "23505") console.error("[chat] create conversation failed:", error.code, error.message);

  // Lost the race (or a transient error): the other request's row should be there.
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data } = await admin.from("conversations").select("*").eq("user_id", userId).maybeSingle<Conversation>();
    if (data) return data;
    await new Promise((r) => setTimeout(r, 150));
  }
  return null;
}

// ---- Agent links (/r/<code>) ----------------------------------------------------------

export const REF_COOKIE = "agent_ref";
export const REF_CODE_RE = /^[a-z0-9][a-z0-9-]{1,29}$/;

export function normalizeRefCode(raw: string): string | null {
  const code = decodeURIComponent(raw).trim().toLowerCase();
  return REF_CODE_RE.test(code) ? code : null;
}

// A customer arrived through a staff member's link: give their chat to that person.
// First link wins — a chat that already has someone assigned is left alone, so customers
// clicking a second ad don't get bounced between agents.
export async function assignFromLink(userId: string, code: string): Promise<void> {
  const admin = createAdminClient();
  const { data: staff } = await admin
    .from("profiles")
    .select("id")
    .eq("ref_code", code)
    .eq("is_admin", true)
    .maybeSingle<{ id: string }>();
  if (!staff) return;

  const { data: conv } = await admin
    .from("conversations")
    .select("id, assigned_admin, ref_code")
    .eq("user_id", userId)
    .maybeSingle<Pick<Conversation, "id" | "assigned_admin" | "ref_code">>();

  if (!conv) {
    const created = await ensureConversation(userId, { assigned_admin: staff.id, ref_code: code });
    // Lost a creation race to a plain request: fall through and assign the row it made.
    if (created && created.assigned_admin === staff.id) return;
    if (created && !created.assigned_admin) {
      await admin.from("conversations").update({ assigned_admin: staff.id, ref_code: code }).eq("id", created.id);
    }
    return;
  }
  if (conv.assigned_admin) return;
  await admin
    .from("conversations")
    .update({ assigned_admin: staff.id, ref_code: conv.ref_code ?? code })
    .eq("id", conv.id)
    .is("assigned_admin", null);
}
