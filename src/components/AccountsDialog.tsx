import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  addAccount,
  adoptShellAccount,
  confirmDialog,
  discoverShellAccounts,
  removeAccount,
} from "../api";
import type { Account } from "../types";
import { CloseIcon } from "./icons";

interface Props {
  accounts: Account[];
  onChange: (accounts: Account[]) => void;
  onClose: () => void;
}

/** Manage the registered Claude accounts. Tokens go straight to the login
    keychain — this dialog only ever sees the masked hint that comes back. */
export function AccountsDialog({ accounts, onChange, onClose }: Props) {
  const [label, setLabel] = useState("");
  const [token, setToken] = useState("");
  const [found, setFound] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  // Move focus into the dialog, and hand it back to whatever opened it.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.querySelector<HTMLElement>("input, button:not(.modal-close)")?.focus();
    return () => previous?.focus?.();
  }, []);

  /** Keep Tab inside the dialog while it's open. */
  function trapTab(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Tab") return;
    const items = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(
        "button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex='-1'])",
      ) ?? [],
    );
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  useEffect(() => {
    discoverShellAccounts()
      .then(setFound)
      .catch(() => setFound([]));
  }, [accounts]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  async function run(work: () => Promise<Account[]>) {
    setBusy(true);
    setError(null);
    try {
      onChange(await work());
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(a: Account) {
    const ok = await confirmDialog(
      "Its token is deleted from the keychain. Projects using it switch to Default the next time they start.",
      `Remove "${a.label}"?`,
    );
    if (ok) await run(() => removeAccount(a.id));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!token.trim()) return;
    await run(() => addAccount(label, token));
    setLabel("");
    setToken("");
  }

  return createPortal(
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="accounts-title"
        ref={dialogRef}
        onKeyDown={trapTab}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="modal-head">
          <h2 id="accounts-title">Claude accounts</h2>
          <button className="icon-btn modal-close" onClick={onClose} title="Close" aria-label="Close">
            <CloseIcon />
          </button>
        </header>

        <p className="modal-note">
          Each project runs its own VS Code, so each one can use a different
          account. A project left on <strong>Default</strong> uses whatever
          Claude Code is already logged in as.
        </p>

        {accounts.length > 0 && (
          <ul className="acct-list">
            {accounts.map((a) => (
              <li key={a.id} className="acct-row">
                <div className="acct-info">
                  <div className="acct-label">{a.label}</div>
                  <div className="acct-hint">{a.hint}</div>
                </div>
                <button
                  className="acct-remove"
                  disabled={busy}
                  title="Forget this account and its keychain token"
                  onClick={() => remove(a)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}

        {found.length > 0 && (
          <div className="acct-found">
            <div className="modal-section-label">Found in your shell profile</div>
            {found.map((f) => (
              <div key={f} className="acct-row">
                <div className="acct-info">
                  <div className="acct-label">{f}</div>
                </div>
                <button
                  className="acct-adopt"
                  disabled={busy}
                  onClick={() => run(() => adoptShellAccount(f, ""))}
                >
                  Add
                </button>
              </div>
            ))}
          </div>
        )}

        <form className="acct-add" onSubmit={submit}>
          <div className="modal-section-label">Add a token</div>
          <input
            className="acct-input"
            aria-label="Account name"
            placeholder="Name (optional)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <input
            className="acct-input"
            type="password"
            aria-label="OAuth token"
            placeholder="CLAUDE_CODE_OAUTH_TOKEN (sk-ant-…)"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <button className="acct-save" type="submit" disabled={busy || !token.trim()}>
            Save to keychain
          </button>
        </form>

        {error && (
          <p className="modal-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>,
    document.body,
  );
}
