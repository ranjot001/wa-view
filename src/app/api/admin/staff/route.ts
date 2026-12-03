import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { listStaff, suggestRefCode } from "@/lib/staff";
import { parsePixelInput } from "@/lib/pixel";

export const runtime = "nodejs";

// Staff management — full admins only.
//   GET                               list staff
//   POST   {name,email,password,role} create a login
//   PATCH  {id,name?,role?,password?,refCode?,metaPixelId?} edit / reset password
//   DELETE {id}                       remove access (login blocked, reply history kept)

const role = z.enum(["admin", "agent"]);
const email = z
  .string()
  .trim()
  .toLowerCase()
  .email("Enter a valid email")
  .refine((e) => !e.endsWith("@sprinter.local"), "That email domain is reserved");
const password = z.string().min(8, "Password must be at least 8 characters").max(72);
const name = z.string().trim().min(1, "Name is required").max(40);
const refCode = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,29}$/, "Link name: 2–30 letters, numbers or dashes");

const createSchema = z.object({ name, email, password, role, refCode: refCode.optional().or(z.literal("")) });
const updateSchema = z.object({
  id: z.string().uuid(),
  name: name.optional(),
  role: role.optional(),
  password: password.optional(),
  refCode: refCode.nullable().optional(), // null clears the link
  // Pixel ID or Meta's whole pixel snippet; null clears it.
  metaPixelId: z
    .string()
    .max(5000)
    .transform((v, ctx) => {
      const id = parsePixelInput(v);
      if (!id) ctx.addIssue({ code: "custom", message: "Paste the Meta Pixel ID (numbers) or the whole pixel code" });
      return id ?? "";
    })
    .nullable()
    .optional(),
});
const deleteSchema = z.object({ id: z.string().uuid() });

const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });

export async function GET() {
  if (!(await requireOwner())) return bad("Forbidden", 403);
  return NextResponse.json({ staff: await listStaff() });
}

export async function POST(req: Request) {
  if (!(await requireOwner())) return bad("Forbidden", 403);
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Invalid request");
  const { name, email, password, role } = parsed.data;
  const code = parsed.data.refCode || (await suggestRefCode(name));

  const admin = createAdminClient();
  const { data: clash } = await admin.from("profiles").select("id").eq("ref_code", code).maybeSingle();
  if (clash) return bad(`The link name "${code}" is already used`);
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { name },
  });
  if (error || !data.user) {
    const msg = /already|registered|exists/i.test(error?.message ?? "")
      ? "A login with this email already exists"
      : "Could not create the account";
    return bad(msg);
  }

  // The auth trigger creates the profile row; mark it as staff.
  const { error: pErr } = await admin
    .from("profiles")
    .upsert({ id: data.user.id, is_admin: true, staff_role: role, display_name: name, email, ref_code: code });
  if (pErr) {
    await admin.auth.admin.deleteUser(data.user.id);
    return bad("Could not create the account", 500);
  }
  return NextResponse.json({ ok: true, staff: await listStaff() });
}

export async function PATCH(req: Request) {
  const ctx = await requireOwner();
  if (!ctx) return bad("Forbidden", 403);
  const parsed = updateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Invalid request");
  const { id, name, role, password, refCode: code, metaPixelId } = parsed.data;
  if (id === ctx.user.id && role && role !== "admin") return bad("You can't remove your own admin role");

  const admin = createAdminClient();
  const { data: target } = await admin.from("profiles").select("id").eq("id", id).eq("is_admin", true).maybeSingle();
  if (!target) return bad("Staff member not found", 404);

  if (metaPixelId !== undefined) {
    const { error } = await admin.from("profiles").update({ meta_pixel_id: metaPixelId }).eq("id", id);
    if (error) {
      const missing = /meta_pixel_id/.test(error.message);
      return bad(missing ? "Run migration 0008_agent_pixels.sql in Supabase first" : "Update failed", 500);
    }
  }
  if (name || role || code !== undefined) {
    const patch: Record<string, string | null> = {};
    if (name) patch.display_name = name;
    if (role) patch.staff_role = role;
    if (code !== undefined) patch.ref_code = code;
    const { error } = await admin.from("profiles").update(patch).eq("id", id);
    if (error?.code === "23505") return bad(`The link name "${code}" is already used`);
    if (error) return bad("Update failed", 500);
  }
  if (password) {
    const { error } = await admin.auth.admin.updateUserById(id, { password });
    if (error) return bad("Could not change the password", 500);
  }
  return NextResponse.json({ ok: true, staff: await listStaff() });
}

export async function DELETE(req: Request) {
  const ctx = await requireOwner();
  if (!ctx) return bad("Forbidden", 403);
  const parsed = deleteSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return bad("Invalid request");
  const { id } = parsed.data;
  if (id === ctx.user.id) return bad("You can't remove yourself");

  const admin = createAdminClient();
  // Block the login (their name stays on past replies), drop staff access right away
  // (every staff check reads is_admin), and send their open chats back to the queue.
  const { error: banErr } = await admin.auth.admin.updateUserById(id, { ban_duration: "876000h" });
  if (banErr) return bad("Could not remove access", 500);
  await admin.from("profiles").update({ is_admin: false, staff_role: null, ref_code: null }).eq("id", id);
  await admin.from("profiles").update({ meta_pixel_id: null }).eq("id", id); // no-op before 0008
  await admin
    .from("conversations")
    .update({ assigned_admin: null, status: "pending_human" })
    .eq("assigned_admin", id)
    .eq("status", "human");
  await admin.from("conversations").update({ assigned_admin: null }).eq("assigned_admin", id);

  return NextResponse.json({ ok: true, staff: await listStaff() });
}
