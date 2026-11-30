import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { listStaff } from "@/lib/staff";
import { AdminConversationList } from "@/components/admin/AdminConversationList";
import type { ConversationWithProfile } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function AdminConversationsPage() {
  const ctx = await requireAdmin();
  if (!ctx) redirect("/admin");

  let q = ctx.supabase
    .from("conversations")
    .select("*, profile:profiles!conversations_user_id_fkey(id,phone,display_name)")
    .order("last_message_at", { ascending: false, nullsFirst: false });
  // Agents only ever see chats assigned to them (also enforced by RLS).
  if (!ctx.isOwner) q = q.eq("assigned_admin", ctx.user.id);

  const [{ data }, staff] = await Promise.all([q.returns<ConversationWithProfile[]>(), listStaff()]);

  return (
    <AdminConversationList
      initial={data ?? []}
      adminName={ctx.profile.display_name || ctx.user.email || "Admin"}
      adminId={ctx.user.id}
      isOwner={ctx.isOwner}
      staff={staff}
    />
  );
}
