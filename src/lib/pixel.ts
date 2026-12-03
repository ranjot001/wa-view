// Meta (Facebook) Pixel helpers — safe to import on the server and in the browser.

// Cookie holding the pixel ID of the agent link the visitor came through (/r/<code>).
export const PIXEL_COOKIE = "agent_px";

const ID_RE = /^\d{5,20}$/;

export function validPixelId(v: string | null | undefined): string | null {
  return v && ID_RE.test(v) ? v : null;
}

// Admins can paste either the bare ID or Meta's whole "<!-- Meta Pixel Code -->" snippet.
export function parsePixelInput(raw: string): string | null {
  const s = raw.trim();
  if (ID_RE.test(s)) return s;
  const m = s.match(/fbq\(\s*['"]init['"]\s*,\s*['"](\d{5,20})['"]/) ?? s.match(/[?&]id=(\d{5,20})/);
  return m ? m[1] : null;
}

type Fbq = (cmd: "track" | "trackCustom", event: string, params?: Record<string, unknown>) => void;

// Send a button event to the visitor's agent pixel. Does nothing for visitors without one.
// Standard events (Lead, Contact, …) use "track"; anything else is sent as a custom event.
const STANDARD = new Set(["Lead", "Contact", "CompleteRegistration", "SubmitApplication", "Subscribe"]);
export function trackPixel(event: string, params?: Record<string, unknown>) {
  if (typeof window === "undefined") return;
  const fbq = (window as unknown as { fbq?: Fbq }).fbq;
  if (!fbq) return;
  try {
    fbq(STANDARD.has(event) ? "track" : "trackCustom", event, params);
  } catch {}
}
