import { getSettings } from "@/lib/settings";

// Web-app manifest for the staff panel (linked from src/app/admin/layout.tsx). A different
// id/scope from the customer app (src/app/manifest.ts), so staff can install it as its
// own app that opens straight into the inbox.
export const dynamic = "force-dynamic";

export async function GET() {
  const { bookName } = await getSettings();
  const name = `${bookName} Staff`;
  const manifest = {
    id: "/admin",
    name,
    short_name: "Staff",
    description: `${bookName} support inbox for admins and agents.`,
    start_url: "/admin/conversations",
    scope: "/admin",
    display: "standalone",
    background_color: "#0a1324",
    theme_color: "#0f1b33",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
  return new Response(JSON.stringify(manifest), {
    headers: { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=300" },
  });
}
