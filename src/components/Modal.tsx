import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "./icons";

interface Props {
  /** id for the heading, which names the dialog */
  titleId: string;
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/** The app's dialog shell: backdrop, heading, focus handling, Escape to close. */
export function Modal({ titleId, title, onClose, children }: Props) {
  const dialogRef = useRef<HTMLDivElement | null>(null);

  // Move focus into the dialog, and hand it back to whatever opened it.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    // Content still loading has nothing to focus yet; the dialog itself will do.
    (dialog?.querySelector<HTMLElement>("input, button:not(.modal-close)") ?? dialog)?.focus();
    return () => previous?.focus?.();
  }, []);

  /** Keep Tab inside the dialog while it's open. */
  function trapTab(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Tab") return;
    const items = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(
        "button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])",
      ) ?? [],
    );
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === dialogRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  // Bubble phase on purpose: content that needs Escape for itself (recording a
  // shortcut) can take it in the capture phase and stop it getting here.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={dialogRef}
        tabIndex={-1}
        onKeyDown={trapTab}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <button className="icon-btn modal-close" onClick={onClose} title="Close" aria-label="Close">
            <CloseIcon />
          </button>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  );
}
