import type { SupabaseClient } from "@supabase/supabase-js";
import type { Message } from "@/lib/types";

type NewMessage = Omit<Message, "id" | "created_at" | "read_at" | "reply_to"> & {
  reply_to?: string | null;
  client_id?: string | null;
};

// Inserts a message, treating a retry of the same send (same client_id) as success:
// if the first attempt actually landed but its response was lost on a bad network,
// the retry returns that original row instead of creating a duplicate.
export async function insertMessageOnce(
  admin: SupabaseClient,
  row: NewMessage
): Promise<{ message: Message | null; duplicate: boolean }> {
  const { data, error } = await admin.from("messages").insert(row).select("*").single<Message>();
  if (data) return { message: data, duplicate: false };
  if (error?.code === "23505" && row.client_id) {
    const { data: existing } = await admin
      .from("messages")
      .select("*")
      .eq("client_id", row.client_id)
      .eq("conversation_id", row.conversation_id)
      .maybeSingle<Message>();
    return { message: existing, duplicate: !!existing };
  }
  if (error) console.error("[messages] insert failed:", error.code, error.message);
  return { message: null, duplicate: false };
}
