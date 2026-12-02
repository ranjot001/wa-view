import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSettings } from "@/lib/settings";
import { ensureConversation } from "@/lib/conversation";
import { ChatClient } from "@/components/chat/ChatClient";
import type { Conversation, Message } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function ChatPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/verify");

  // Ensure a conversation exists for this user. Customers can't write tables directly
  // (migration 0003), so create it with the service role, scoped to this user's id.
  const [{ data: existing }, settings, { data: me }] = await Promise.all([
    supabase.from("conversations").select("*").eq("user_id", user.id).maybeSingle<Conversation>(),
    getSettings(),
    supabase.from("profiles").select("is_admin").eq("id", user.id).maybeSingle<{ is_admin: boolean }>(),
  ]);
  // Staff opening the customer app (e.g. it was installed instead of the staff app) go to
  // their inbox, not a customer chat of their own.
  if (me?.is_admin) redirect("/admin/conversations");
  let conversation = existing;

  if (!conversation) {
    conversation = await ensureConversation(user.id);
  }

  if (!conversation) {
    throw new Error("Could not create conversation");
  }

  // Newest messages only, so long chats still open fast.
  const { data: latest } = await supabase
    .from("messages")
    .select("*")
    .eq("conversation_id", conversation.id)
    .order("created_at", { ascending: false })
    .limit(200)
    .returns<Message[]>();
  const messages = (latest ?? []).reverse();

  return (
    <ChatClient
      conversation={conversation}
      initialMessages={messages ?? []}
      bookName={settings.bookName}
      supportName={settings.supportName}
      customerPhone={user.phone ? `+${user.phone.replace(/^\+/, "")}` : ""}
    />
  );
}
