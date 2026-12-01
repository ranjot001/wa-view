// Shared domain types mirroring the Postgres schema (see supabase/migrations).

export type ConversationStatus = "bot" | "pending_human" | "human" | "closed";
export type SenderType = "user" | "bot" | "admin";
export type MediaType = "image" | "audio" | "file";
export type StaffRole = "admin" | "agent";

export interface Profile {
  id: string;
  phone: string | null;
  display_name: string | null;
  is_admin: boolean;
  staff_role: StaffRole | null;
  ref_code: string | null;
  email: string | null;
  created_at: string;
  last_seen_at: string | null;
}

export interface Conversation {
  id: string;
  user_id: string;
  status: ConversationStatus;
  assigned_admin: string | null;
  ref_code: string | null; // agent link the customer arrived through (/r/<code>)
  last_message_at: string | null;
  last_message_preview: string | null; // "Hi", "📷 Photo"… (set by the message trigger)
  last_message_sender: SenderType | null;
  unread_count: number; // customer messages staff haven't read yet
  created_at: string;
}

export interface Message {
  id: string;
  conversation_id: string;
  sender_type: SenderType;
  sender_id: string | null;
  body: string | null;
  media_url: string | null;
  media_type: MediaType | null;
  reply_to: string | null;
  created_at: string;
  read_at: string | null;
}

// Conversation joined with the user's profile, used by the admin dashboard.
export interface ConversationWithProfile extends Conversation {
  profile: Pick<Profile, "id" | "phone" | "display_name"> | null;
}
