import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { assignFromLink, normalizeRefCode, REF_COOKIE } from "@/lib/conversation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Agent ad link: /r/<code>  (e.g. reddycustomerscare.com/r/rahul)
//  - already signed in → assign their chat now and open it
//  - otherwise → remember the code for 30 days, and assign right after they log in
// Unknown codes just continue to the normal login, so a typo never shows an error page.
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const code = normalizeRefCode((await params).code);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const to = (path: string) => NextResponse.redirect(new URL(path, req.url), 303);

  if (user) {
    if (code) await assignFromLink(user.id, code).catch((e) => console.error("[r] agent link:", e));
    return to("/chat");
  }
  const res = to("/verify");
  if (code) {
    res.cookies.set(REF_COOKIE, code, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
  }
  return res;
}
