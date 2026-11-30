import { createAdminClient } from "@/lib/supabase/admin";
import type { StaffRole } from "@/lib/types";

export interface StaffMember {
  id: string;
  name: string;
  email: string | null;
  role: StaffRole;
}

// Every staff account (admins + agents), for assignment menus and the staff page.
export async function listStaff(): Promise<StaffMember[]> {
  const { data } = await createAdminClient()
    .from("profiles")
    .select("id, display_name, email, staff_role")
    .eq("is_admin", true)
    .order("display_name", { ascending: true })
    .returns<{ id: string; display_name: string | null; email: string | null; staff_role: StaffRole | null }[]>();
  return (data ?? []).map((p) => ({
    id: p.id,
    name: p.display_name || p.email || "Staff",
    email: p.email,
    role: p.staff_role ?? "admin",
  }));
}
