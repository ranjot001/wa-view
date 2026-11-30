import { AdminCallCenter } from "@/components/admin/AdminCallCenter";
import { requireAdmin } from "@/lib/auth";

// Persists across the inbox and thread pages so incoming calls ring anywhere.
export default async function AdminConversationsLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireAdmin();
  return (
    <>
      {children}
      {ctx && <AdminCallCenter staffId={ctx.user.id} isOwner={ctx.isOwner} />}
    </>
  );
}
