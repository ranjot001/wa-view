"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Logo } from "@/components/ui/Logo";
import { ChatBubbleIcon } from "@/components/ui/Icons";
import { nationalPhoneSchema } from "@/lib/validation";
import { formatNationalPartial } from "@/lib/format";
import { BRAND } from "@/lib/env";
import { LoginInstallCard } from "./LoginInstallCard";
import { pushStatus } from "@/lib/notify";
import { trackPixel } from "@/lib/pixel";

// Turned off for now: after entering the number, go straight to the chat instead of the
// full-page install step (/install). Set to true to bring the install step back.
const SHOW_INSTALL_STEP_AFTER_LOGIN = false;

// Customer entry: mobile number only (no OTP), then straight into the chat.
export function VerifyClient({ countryCode, bookName }: { countryCode: string; bookName: string }) {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [askingNotify, setAskingNotify] = useState(false);

  async function start() {
    setError(null);
    const parsed = nationalPhoneSchema.safeParse(phone);
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    // Ask to allow notifications right on this tap (browsers only show the prompt from a
    // tap), while signing in. Once allowed, the chat page subscribes this phone for
    // reply notifications. Skipped if already answered, or not possible (iPhone outside
    // the installed app).
    const ask = pushStatus() === "default";
    const permission = ask
      ? Promise.resolve(Notification.requestPermission()).catch(() => "default")
      : Promise.resolve(null);
    setAskingNotify(ask);
    setLoading(true);
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone }),
    });
    if (!res.ok) {
      setLoading(false);
      setAskingNotify(false);
      const { error } = await res.json().catch(() => ({ error: "Sign-in failed" }));
      setError(error || "Sign-in failed");
      return;
    }
    // Start Chat button → "Lead" on the agent's Meta Pixel (only for visitors from a pixel ad link).
    trackPixel("Lead", { content_name: "Start Chat" });
    // Leaving the page would close the prompt unanswered, so wait for the answer (with a
    // cap so nobody gets stuck if they ignore it).
    await Promise.race([permission, new Promise((r) => setTimeout(r, 30_000))]);
    setAskingNotify(false);
    router.replace(SHOW_INSTALL_STEP_AFTER_LOGIN ? "/install" : "/chat");
    router.refresh();
  }

  return (
    <main className="brand-bg min-h-dvh flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-[420px] rounded-3xl border border-[var(--brand-border)] bg-[var(--brand-card)]/90 p-7 shadow-2xl backdrop-blur">
        <div className="flex justify-center pb-2">
          <Logo size={280} />
        </div>
        <div className="my-4 h-px w-full bg-gradient-to-r from-transparent via-[var(--brand-gold)]/40 to-transparent" />

        <h1 className="sr-only">{bookName}</h1>
        <p className=" text-center text-sm text-neutral-400">{BRAND.subtitle}</p>

        <div className="mt-6 flex items-stretch overflow-hidden rounded-2xl border border-[var(--brand-gold)]/30 bg-black/40 focus-within:border-[var(--brand-gold)]/70">
          <span className="flex items-center bg-black/50 px-4 text-sm font-semibold text-[var(--brand-gold)]">
            {countryCode}
          </span>
          <input
            inputMode="numeric"
            autoFocus
            maxLength={10}
            value={phone}
            onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
            onKeyDown={(e) => e.key === "Enter" && start()}
            placeholder="10-digit mobile"
            className="w-full bg-transparent px-4 py-3.5 text-[15px] text-white placeholder:text-neutral-500 outline-none"
          />
        </div>

        {/* Big, formatted read-back so a wrong digit is easy to spot before starting. */}
        <div className="mt-3 min-h-[52px] text-center" aria-live="polite">
          {phone ? (
            <>
              <p className="text-[11px] uppercase tracking-[0.18em] text-neutral-500">
                {phone.length === 10 ? "You'll chat as" : `${phone.length}/10 digits`}
              </p>
              <p
                data-testid="phone-preview"
                className={`mt-0.5 text-xl font-bold tracking-wider tabular-nums ${
                  phone.length === 10 ? "text-[var(--gold-300)]" : "text-neutral-400"
                }`}
              >
                {countryCode} {formatNationalPartial(phone)}
              </p>
            </>
          ) : (
            <p className="pt-4 text-xs text-neutral-500">Double-check your number — your chat is linked to it.</p>
          )}
        </div>

        <button
          onClick={start}
          disabled={loading}
          className="rec-pulse mt-2 flex w-full items-center justify-center gap-2 rounded-2xl btn-gold px-4 py-3.5 font-bold"
        >
          <ChatBubbleIcon className="h-5 w-5" />
          {loading ? "Starting…" : "Start Chat"}
        </button>

        {askingNotify && (
          <p className="mt-3 rounded-lg bg-emerald-500/10 px-3 py-2 text-center text-sm font-medium text-emerald-300">
            🔔 Tap <b>Allow</b> to get a sound &amp; alert when support replies
          </p>
        )}

        {error && (
          <p className="mt-4 rounded-lg bg-red-500/10 px-3 py-2 text-center text-sm text-red-300">
            {error}
          </p>
        )}

        <LoginInstallCard bookName={bookName} />

        <div className="mt-6 flex items-center justify-center gap-5 text-xs text-neutral-500">
          <span className="flex items-center gap-1"><Dot /> Secure</span>
          <span className="flex items-center gap-1"><Dot /> 24/7 Support</span>
          <span className="flex items-center gap-1"><Dot /> Instant reply</span>
        </div>
      </div>
    </main>
  );
}

const Dot = () => <span className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--brand-gold)]" />;
