import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Profile, StaffRole } from "@/lib/types";

// Returns the signed-in staff member (admin or agent), or null if not staff / not signed in.
//  - role "admin": full access (every chat, assignment, staff, settings)
//  - role "agent": only chats assigned to them
export async function requireAdmin() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .single<Profile>();

  if (!profile?.is_admin) return null;
  const role: StaffRole = profile.staff_role ?? "admin"; // legacy admins have no role set
  return { user, profile, supabase, role, isOwner: role === "admin" };
}

export type StaffContext = NonNullable<Awaited<ReturnType<typeof requireAdmin>>>;

// Full admins only (staff management, settings, assigning chats to others).
export async function requireOwner() {
  const ctx = await requireAdmin();
  return ctx?.isOwner ? ctx : null;
}

// Server-side check for routes that use the service role (which bypasses RLS):
// admins can access any conversation, agents only the ones assigned to them.
export async function staffCanAccess(ctx: StaffContext, conversationId: string): Promise<boolean> {
  const { data } = await createAdminClient()
    .from("conversations")
    .select("assigned_admin")
    .eq("id", conversationId)
    .maybeSingle<{ assigned_admin: string | null }>();
  if (!data) return false;
  return ctx.isOwner || data.assigned_admin === ctx.user.id;
}
