import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { assignFromLink, normalizeRefCode, REF_COOKIE } from "@/lib/conversation";
import { PIXEL_COOKIE, validPixelId } from "@/lib/pixel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COOKIE = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: 60 * 60 * 24 * 30,
};

// The link owner's Meta Pixel: a pixel ID, null when they have none, undefined for an
// unknown code (or before migration 0008 has been run).
async function pixelFor(code: string): Promise<string | null | undefined> {
  const { data, error } = await createAdminClient()
    .from("profiles")
    .select("meta_pixel_id")
    .eq("ref_code", code)
    .eq("is_admin", true)
    .maybeSingle<{ meta_pixel_id: string | null }>();
  if (error || !data) return undefined;
  return validPixelId(data.meta_pixel_id);
}

// Agent ad link: /r/<code>  (e.g. reddycustomerscare.com/r/rahul)
//  - already signed in → assign their chat now and open it
//  - otherwise → remember the code for 30 days, and assign right after they log in
//  - either way, if that agent has a Meta Pixel, every page the visitor sees loads it
// Unknown codes just continue to the normal login, so a typo never shows an error page.
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const code = normalizeRefCode((await params).code);
  const supabase = await createClient();
  const [
    {
      data: { user },
    },
    pixel,
  ] = await Promise.all([supabase.auth.getUser(), code ? pixelFor(code).catch(() => undefined) : undefined]);

  const to = (path: string) => {
    const res = NextResponse.redirect(new URL(path, req.url), 303);
    // The latest ad clicked decides the pixel: a link without one stops the old pixel.
    if (pixel) res.cookies.set(PIXEL_COOKIE, pixel, COOKIE);
    else if (pixel === null) res.cookies.delete(PIXEL_COOKIE);
    return res;
  };

  if (user) {
    if (code) await assignFromLink(user.id, code).catch((e) => console.error("[r] agent link:", e));
    return to("/chat");
  }
  const res = to("/verify");
  if (code) res.cookies.set(REF_COOKIE, code, COOKIE);
  return res;
}
