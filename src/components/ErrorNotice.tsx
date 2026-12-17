// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// ErrorNotice — selectable, copyable error display (design §4.26).
//
// Every error surfaced by the app must be cleanly copyable for filing
// issues: the text is selectable and wraps instead of clipping, a Copy
// button puts the FULL message on the clipboard, and dismissal is an
// explicit × — clicking/selecting the text never dismisses it.
import { useEffect, useRef, useState } from "react";
import { paragraphsOf } from "../textBlocks";

async function copyText(text: string): Promise<boolean> {
  // secure contexts (tauri://) have the async clipboard API...
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* fall through to the legacy path */
    }
  }
  // ...everything else gets a hidden textarea + execCommand
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.left = "-9999px";
  document.body.appendChild(ta);
  ta.select();
  let ok: boolean;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

/** shared copy affordance — the §4.26 clipboard rule for any
    piece of text the user may want to grab (error toasts, image paths). */
export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "ok" | "fail">("idle");
  // the "✓ copied" reset timer — cleared on re-click (a second
  // click's ok state must not be clobbered by the first click's timer)
  // and on unmount (toasts can be dismissed mid-window)
  const timerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timerRef.current), []);
  const title = state === "ok" ? "copied!" : state === "fail" ? "copy failed — select the text and copy manually" : "copy to clipboard";
  return (
    <button
      type="button"
      className="err-copy"
      title={title}
      onClick={() => {
        void copyText(text).then((ok) => {
          window.clearTimeout(timerRef.current);
          setState(ok ? "ok" : "fail");
          timerRef.current = window.setTimeout(() => setState("idle"), 1500);
        });
      }}
    >
      {state === "ok" ? "✓ copied" : state === "fail" ? "✕ failed" : label}
    </button>
  );
}

/** Runtime error toast (design §4.26): text + Copy + explicit ×. */
export function ErrorToast({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <div className="toast" role="alert">
      <span className="toast-text">{message}</span>
      <CopyButton text={message} />
      <button type="button" className="err-dismiss" title="dismiss" aria-label="dismiss error" onClick={onDismiss}>
        ×
      </button>
    </div>
  );
}

/** Info toast (design §4.26): a quiet guidance message — expected
    no-ops and hints, NOT failures. No Copy, no ×; it auto-goes-away on
    the next user action (the App wires that). Stacks above a live error
    toast (`.toast.info` offset in styles.css). */
export function InfoToast({ message }: { message: string }) {
  return (
    <div className="toast info" role="status">
      <span className="toast-text">{message}</span>
    </div>
  );
}

/** Fatal load-failure screen (design §4.26, #466): selectable text +
    Copy. The message renders as flowing paragraphs — its hard line
    breaks collapse so the text wraps to fit; Copy still writes the
    FULL raw message (line breaks included). */
export function FatalError({ title, message }: { title: string; message: string }) {
  return (
    <div className="fatal">
      <h2>{title}</h2>
      <div className="fatal-text">
        {paragraphsOf(message).map((p, i) => (
          <p key={i}>{p}</p>
        ))}
      </div>
      <CopyButton text={`${title}\n${message}`} label="Copy error" />
    </div>
  );
}
