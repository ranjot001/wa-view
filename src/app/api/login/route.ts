import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { nationalPhoneSchema, toE164 } from "@/lib/validation";
import { signInByPhone } from "@/lib/phoneLogin";
import { clientIp, rateLimit } from "@/lib/security";
import { assignFromLink, normalizeRefCode, REF_COOKIE } from "@/lib/conversation";
import { cookies } from "next/headers";

export const runtime = "nodejs";

const TOO_MANY = { error: "Too many attempts — please wait a few minutes" };

// Customer sign-in with just a mobile number (see src/lib/phoneLogin.ts).
export async function POST(req: Request) {
  const { phone } = await req.json().catch(() => ({ phone: "" }));
  const p = nationalPhoneSchema.safeParse(phone);
  if (!p.success) return NextResponse.json({ error: p.error.issues[0].message }, { status: 400 });

  // Per IP: stops scripts from mass-creating accounts. Per number: stops hammering one number.
  if (!(await rateLimit(`login:ip:${clientIp(req)}`, 10, 600))) {
    return NextResponse.json(TOO_MANY, { status: 429 });
  }
  if (!(await rateLimit(`login:phone:${p.data}`, 5, 600))) {
    return NextResponse.json(TOO_MANY, { status: 429 });
  }

  const { error, status, userId } = await signInByPhone(toE164(p.data, env.defaultCountryCode()));
  if (error) {
    if (status && status < 500) return NextResponse.json({ error }, { status });
    console.error("[api/login]", error);
    return NextResponse.json({ error: "Could not sign in — please try again" }, { status: 500 });
  }
  // Came in through an agent's ad link (/r/<code>): assign the chat to them.
  const jar = await cookies();
  const code = normalizeRefCode(jar.get(REF_COOKIE)?.value ?? "");
  if (code && userId) {
    await assignFromLink(userId, code).catch((e) => console.error("[api/login] agent link:", e));
    jar.delete(REF_COOKIE);
  }
  return NextResponse.json({ ok: true });
}
