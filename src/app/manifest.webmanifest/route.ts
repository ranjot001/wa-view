import { getSettings } from "@/lib/settings";

// Customer app manifest, served at /manifest.webmanifest. The installed app is named after
// the admin's book name.
//
// This is a route handler on purpose, not Next's file-based app/manifest.ts: a file-based
// manifest overrides every layout's `manifest` setting, which made the staff panel
// install as the customer app. Now the root layout links this file and
// src/app/admin/layout.tsx links /staff.webmanifest instead.
export const dynamic = "force-dynamic";

export async function GET() {
  const { bookName } = await getSettings();
  const manifest = {
    id: "/",
    name: bookName,
    short_name: bookName.length > 12 ? bookName.split(" ")[0] : bookName,
    description: `Chat with ${bookName} support.`,
    start_url: "/chat",
    scope: "/",
    display: "standalone",
    background_color: "#0a1324",
    theme_color: "#0a1324",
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
