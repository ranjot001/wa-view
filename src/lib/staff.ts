import { createAdminClient } from "@/lib/supabase/admin";
import type { StaffRole } from "@/lib/types";

export interface StaffMember {
  id: string;
  name: string;
  email: string | null;
  role: StaffRole;
  refCode: string | null; // ad link: /r/<refCode>
  metaPixelId: string | null; // Meta Pixel for visitors from that link
}

type Row = {
  id: string;
  display_name: string | null;
  email: string | null;
  staff_role: StaffRole | null;
  ref_code: string | null;
  meta_pixel_id?: string | null;
};

// Every staff account (admins + agents), for assignment menus and the staff page.
export async function listStaff(): Promise<StaffMember[]> {
  const query = (cols: string) =>
    createAdminClient()
      .from("profiles")
      .select(cols)
      .eq("is_admin", true)
      .order("display_name", { ascending: true })
      .returns<Row[]>();
  let res = await query("id, display_name, email, staff_role, ref_code, meta_pixel_id");
  // Before migration 0008 there's no pixel column — still list the team.
  if (res.error) res = await query("id, display_name, email, staff_role, ref_code");
  return (res.data ?? []).map((p) => ({
    id: p.id,
    name: p.display_name || p.email || "Staff",
    email: p.email,
    role: p.staff_role ?? "admin",
    refCode: p.ref_code,
    metaPixelId: p.meta_pixel_id ?? null,
  }));
}

// "Rahul Sharma" -> "rahul-sharma", made unique against existing codes ("rahul-sharma-2").
export async function suggestRefCode(name: string): Promise<string> {
  const base =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 24) || "agent";
  const seed = base.length >= 2 ? base : `${base}-agent`;
  const { data } = await createAdminClient()
    .from("profiles")
    .select("ref_code")
    .like("ref_code", `${seed}%`)
    .returns<{ ref_code: string }[]>();
  const taken = new Set((data ?? []).map((r) => r.ref_code));
  if (!taken.has(seed)) return seed;
  for (let i = 2; ; i++) if (!taken.has(`${seed}-${i}`)) return `${seed}-${i}`;
}
