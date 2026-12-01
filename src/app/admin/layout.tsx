import type { Metadata } from "next";
import { AdminCallCenter } from "@/components/admin/AdminCallCenter";
import { AdminNotifier } from "@/components/admin/AdminNotifier";
import { requireAdmin } from "@/lib/auth";
import { getSettings } from "@/lib/settings";

// The staff panel installs as its own phone app ("<book> Staff"), separate from the
// customer app: it opens straight into the inbox and stays signed in.
export async function generateMetadata(): Promise<Metadata> {
  const { bookName } = await getSettings();
  return {
    manifest: "/staff.webmanifest",
    appleWebApp: { capable: true, title: `${bookName} Staff`, statusBarStyle: "default" },
  };
}

// Persists across every staff page so incoming calls ring and new-message popups show
// anywhere in the panel. Signed-out visitors (the /admin login page) get neither.
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireAdmin();
  return (
    <>
      {children}
      {ctx && <AdminNotifier />}
      {ctx && <AdminCallCenter staffId={ctx.user.id} isOwner={ctx.isOwner} />}
    </>
  );
}
