import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth";
import { listStaff } from "@/lib/staff";
import { AdminStaff } from "@/components/admin/AdminStaff";

export const dynamic = "force-dynamic";

export default async function AdminStaffPage() {
  const ctx = await requireOwner();
  if (!ctx) redirect("/admin");
  return <AdminStaff initial={await listStaff()} meId={ctx.user.id} />;
}
