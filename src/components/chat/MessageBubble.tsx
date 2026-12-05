"use client";

import Image from "next/image";
import type { UiMessage } from "./useRealtimeMessages";
import { LocalTime } from "@/components/ui/LocalTime";
import { CheckDouble, CheckSingle, FileIcon } from "@/components/ui/Icons";
import { VoiceMessage } from "./VoiceMessage";

// `mine` = rendered on the right (current viewer's own side).
export function MessageBubble({
  m: raw,
  mine,
  label,
  onRetry,
}: {
  m: UiMessage;
  mine: boolean;
  // Tap handler for a message that failed to send.
  onRetry?: (m: UiMessage) => void;
  // Sender name shown at the top of incoming bubbles (e.g. the book name for the bot).
  label?: string;
}) {
  // Defense in depth: only ever render https attachment links (never javascript:/data:).
  const m = raw.media_url && !raw.media_url.startsWith("https://") ? { ...raw, media_url: null } : raw;
  return (
    <div className={`flex px-3 md:px-[6%] ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className={`relative max-w-[85%] rounded-xl px-3 py-2 text-[15px] leading-snug text-neutral-900 shadow-sm md:max-w-[62%] ${
          mine ? "bubble-out rounded-tr-none bg-[var(--wa-out)]" : "bubble-in rounded-tl-none bg-[var(--wa-in)]"
        }`}
      >
        {!mine && (label || m.sender_type === "bot") && (
          <p className="mb-0.5 text-[13px] font-semibold text-neutral-800">{label || "Assistant"}</p>
        )}

        {m.media_type === "image" && m.media_url && (
          <a href={m.media_url} target="_blank" rel="noopener noreferrer" className="block">
            <Image
              src={m.media_url}
              alt="shared image"
              width={260}
              height={260}
              unoptimized
              className="mb-1 max-h-72 w-auto rounded-md object-cover"
            />
          </a>
        )}

        {m.media_type === "audio" && m.media_url && (
          <VoiceMessage src={m.media_url} mine={mine} />
        )}

        {m.media_type === "file" && m.media_url && (
          <a
            href={m.media_url}
            target="_blank"
            rel="noopener noreferrer"
            className="mb-1 flex items-center gap-2 rounded-md bg-black/5 px-3 py-2 text-sm text-neutral-700"
          >
            <FileIcon className="h-5 w-5 shrink-0" />
            <span className="truncate">Attachment</span>
          </a>
        )}

        {m.body && <span className="whitespace-pre-wrap break-words">{m.body}</span>}

        <span className="float-right ml-2 mt-1 flex select-none items-center gap-1 text-[10px] text-neutral-500">
          <LocalTime iso={m.created_at} />
          {mine && m.pending === "sending" && <ClockIcon />}
          {/* Ticks: one grey = sent, not seen yet · two blue = seen by the other side. */}
          {mine && !m.pending &&
            (m.read_at ? (
              <CheckDouble className="h-3.5 w-3.5" style={{ color: "var(--wa-tick)" }} aria-label="Seen" />
            ) : (
              <CheckSingle className="h-3.5 w-3.5" style={{ color: "#9aa0a6" }} aria-label="Sent" />
            ))}
        </span>
        {m.pending === "failed" && (
          <button
            onClick={() => onRetry?.(m)}
            className="mt-1 block w-full text-right text-[12px] font-semibold text-red-600"
          >
            ⚠ Not sent · Tap to retry
          </button>
        )}
      </div>
    </div>
  );
}

function ClockIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-3 w-3" aria-label="Sending">
      <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 4.5V8l2.5 1.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
