import { redirect } from "next/navigation";
import { requireAdmin, staffCanAccess } from "@/lib/auth";
import { listStaff } from "@/lib/staff";
import { AdminThread } from "@/components/admin/AdminThread";
import type { Conversation, Message, Profile } from "@/lib/types";

export const dynamic = "force-dynamic";

// Only the newest messages are sent with the page; this keeps long chats fast to open.
const INITIAL_MESSAGES = 200;

export default async function AdminThreadPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const ctx = await requireAdmin();
  if (!ctx) redirect("/admin");
  if (!(await staffCanAccess(ctx, id))) redirect("/admin/conversations");

  const [{ data: conversation }, { data: messages }, staff] = await Promise.all([
    ctx.supabase.from("conversations").select("*").eq("id", id).maybeSingle<Conversation>(),
    ctx.supabase
      .from("messages")
      .select("*")
      .eq("conversation_id", id)
      .order("created_at", { ascending: false })
      .limit(INITIAL_MESSAGES)
      .returns<Message[]>(),
    ctx.isOwner ? listStaff() : Promise.resolve([]),
  ]);
  if (!conversation) redirect("/admin/conversations");

  const { data: profile } = await ctx.supabase
    .from("profiles")
    .select("*")
    .eq("id", conversation.user_id)
    .maybeSingle<Profile>();

  return (
    <AdminThread
      conversation={conversation}
      customer={profile}
      initialMessages={(messages ?? []).reverse()}
      staffId={ctx.user.id}
      isOwner={ctx.isOwner}
      staff={staff}
    />
  );
}
