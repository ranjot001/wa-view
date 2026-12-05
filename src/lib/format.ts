// Small presentation helpers shared across chat UI.

// Every date and time in the app is shown in India time, whatever the viewer's device is
// set to (an admin abroad still sees "Today" as the Indian day). India has no daylight
// saving, so IST is always UTC+5:30.
export const APP_TIME_ZONE = "Asia/Kolkata";
const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

// Calendar parts of a moment, as a clock in India shows it.
export function istParts(d: Date) {
  const s = new Date(d.getTime() + IST_OFFSET_MS);
  return { year: s.getUTCFullYear(), month: s.getUTCMonth(), day: s.getUTCDate(), hour: s.getUTCHours(), minute: s.getUTCMinutes() };
}

// Midnight in India on the given date (month is 0-based; day may overflow, like Date).
export function istMidnight(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month, day) - IST_OFFSET_MS);
}

// Midnight in India at the start of the Indian day containing `d`.
export function istStartOfDay(d: Date): Date {
  const p = istParts(d);
  return istMidnight(p.year, p.month, p.day);
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: APP_TIME_ZONE,
  });
}

export function formatDate(d: Date): string {
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: APP_TIME_ZONE });
}

export function dayKey(iso: string): string {
  const p = istParts(new Date(iso));
  return `${p.year}-${p.month}-${p.day}`;
}

export function dayLabel(iso: string): string {
  const d = new Date(iso);
  const diffDays = Math.round((istStartOfDay(new Date()).getTime() - istStartOfDay(d).getTime()) / DAY_MS);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return formatDate(d);
}

// "+919876543210" / "919876543210" -> "+91 98765 43210". Falls back to the raw value.
export function formatPhone(phone: string | null | undefined): string {
  if (!phone) return "";
  const d = phone.replace(/\D/g, "");
  if (d.length < 10) return phone;
  const national = d.slice(-10);
  const cc = d.slice(0, -10);
  return `${cc ? `+${cc} ` : ""}${national.slice(0, 5)} ${national.slice(5)}`;
}

// Partial national number while typing: "98765432" -> "98765 432".
export function formatNationalPartial(digits: string): string {
  return digits.length > 5 ? `${digits.slice(0, 5)} ${digits.slice(5)}` : digits;
}
