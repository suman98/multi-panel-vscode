import { useEffect, useState } from "react";
import {
  confirmDialog,
  listShortcuts,
  onShortcutRecorded,
  onShortcutsChanged,
  removeShortcut,
  requestAccessibility,
  runShortcut,
  saveShortcut,
  setShortcutRecording,
} from "../api";
import { relativeTime } from "../format";
import { useMinuteTick, useStableCallback } from "../hooks";
import {
  isModifierKey,
  keyProblem,
  modifierNames,
  modifiersOf,
  NO_MODIFIERS,
  triggerNames,
} from "../shortcuts";
import type { Shortcut, Trigger } from "../types";
import { EditIcon, PlayIcon, TrashIcon } from "./icons";

function Keys({ names }: { names: string[] }) {
  return (
    <span className="sc-keys">
      {names.map((n) => (
        <kbd key={n}>{n}</kbd>
      ))}
    </span>
  );
}

/** Click it, then press the combination. Keys are read here; mouse buttons come
    from the backend, because WebKit reports every side button as the middle one. */
function Recorder({
  trigger,
  onRecord,
}: {
  trigger: Trigger | null;
  onRecord: (trigger: Trigger) => void;
}) {
  const [recording, setRecording] = useState(false);
  const [held, setHeld] = useState(NO_MODIFIERS);
  const [problem, setProblem] = useState<string | null>(null);

  const finish = useStableCallback((t: Trigger) => {
    setRecording(false);
    onRecord(t);
  });

  useEffect(() => {
    if (!recording) return;
    setHeld(NO_MODIFIERS);
    setProblem(null);
    // Suspends the existing shortcuts, so pressing one records it instead of
    // running it.
    setShortcutRecording(true).catch((e) => setProblem(String(e)));
    const unlisten = onShortcutRecorded(finish);

    const swallow = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      swallow(e);
      if (e.repeat) return;
      const mods = modifiersOf(e);
      setHeld(mods);
      if (isModifierKey(e)) return;
      if (e.key === "Escape" && modifierNames(mods).length === 0) {
        setRecording(false);
        return;
      }
      const why = keyProblem(mods, e.code);
      setProblem(why);
      if (!why) finish({ ...mods, kind: "key", code: e.code });
    };
    const onKeyUp = (e: KeyboardEvent) => {
      swallow(e);
      setHeld(modifiersOf(e));
    };
    const stop = () => setRecording(false);

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("contextmenu", swallow, true);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("contextmenu", swallow, true);
      window.removeEventListener("blur", stop);
      unlisten.then((off) => off()).catch(() => {});
      setShortcutRecording(false).catch((e) => console.error("failed to resume shortcuts", e));
    };
  }, [recording, finish]);

  const heldNames = modifierNames(held);
  return (
    <>
      <button
        type="button"
        className={"sc-recorder" + (recording ? " recording" : "")}
        aria-pressed={recording}
        onClick={() => setRecording((r) => !r)}
      >
        {recording ? (
          heldNames.length > 0 ? (
            <Keys names={[...heldNames, "…"]} />
          ) : (
            "Press keys, or hold keys and click"
          )
        ) : trigger ? (
          <Keys names={triggerNames(trigger)} />
        ) : (
          "Record shortcut"
        )}
        <span className="sc-recorder-hint">
          {recording ? "Esc to cancel" : trigger ? "Change" : ""}
        </span>
      </button>
      {recording && problem && (
        <p className="sc-problem" role="status">
          {problem}
        </p>
      )}
    </>
  );
}

/** Shown in place of the raw error when a script was blocked from controlling
    other apps, since the fix is a macOS permission and not the script. The
    backend has already opened the settings page by the time this appears. */
function AccessNeeded() {
  const [note, setNote] = useState<string | null>(null);

  async function open() {
    try {
      setNote((await requestAccessibility()) ? "Access is on. Run the shortcut again." : null);
    } catch (e) {
      setNote(String(e));
    }
  }

  return (
    <div className="sc-access">
      <p>
        This command controls other apps, which macOS blocks by default. Turn on Code Project
        Manager under Accessibility in System Settings, then run it again.
      </p>
      <button className="btn btn-quiet" onClick={open}>
        Open settings
      </button>
      {note && <p role="status">{note}</p>}
    </div>
  );
}

interface Draft {
  /** null while adding a new one */
  id: string | null;
  name: string;
  trigger: Trigger | null;
  command: string;
}

const EMPTY: Draft = { id: null, name: "", trigger: null, command: "" };

function status(s: Shortcut): string {
  if (s.running) return "Running…";
  if (!s.last_run) return "Not run yet";
  return `${s.last_run.ok ? "Ran" : "Failed"} ${relativeTime(s.last_run.at)}`;
}

/** The form sits below the list, so a long list would open it out of sight. */
function reveal(form: HTMLFormElement | null) {
  form?.scrollIntoView({ block: "nearest" });
}

export function ShortcutRunner() {
  const [shortcuts, setShortcuts] = useState<Shortcut[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useMinuteTick();

  useEffect(() => {
    listShortcuts()
      .then(setShortcuts)
      .catch((e) => setError(String(e)));
    const unlisten = onShortcutsChanged(setShortcuts);
    return () => {
      unlisten.then((off) => off()).catch(() => {});
    };
  }, []);

  // With nothing saved yet there's nothing to look at, so go straight to adding.
  const form = draft ?? (shortcuts?.length === 0 ? EMPTY : null);
  const patch = (change: Partial<Draft>) => setDraft((d) => ({ ...(d ?? EMPTY), ...change }));

  async function run(work: () => Promise<Shortcut[]>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      setShortcuts(await work());
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function edit(next: Draft | null) {
    setError(null);
    setDraft(next);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form?.trigger || !form.command.trim()) return;
    const { id, name, trigger, command } = form;
    if (await run(() => saveShortcut(id, name, trigger, command))) setDraft(null);
  }

  async function remove(s: Shortcut) {
    const ok = await confirmDialog(
      `${triggerNames(s.trigger).join(" + ")} will stop running its command.`,
      `Remove "${s.name || s.command}"?`,
    );
    if (!ok) return;
    if ((await run(() => removeShortcut(s.id))) && draft?.id === s.id) setDraft(null);
  }

  return (
    <section aria-labelledby="shortcuts-title">
      <div className="sc-head">
        <h3 id="shortcuts-title">Shortcut Runner</h3>
        {!form && shortcuts && (
          <button className="btn btn-quiet" onClick={() => edit(EMPTY)}>
            Add shortcut
          </button>
        )}
      </div>
      <p className="modal-note">
        Press a key or mouse combination in any app to run a bash command. Shortcuts work while
        Code Project Manager is open.
      </p>

      {shortcuts && shortcuts.length > 0 && (
        <ul className="acct-list">
          {shortcuts.map((s) => (
            <li key={s.id} className="acct-row">
              <div className="acct-info">
                <Keys names={triggerNames(s.trigger)} />
                {s.name && <div className="acct-label sc-name">{s.name}</div>}
                <div className="sc-command" title={s.command}>
                  {s.command}
                </div>
                {s.error ? (
                  <div className="sc-status failed">Not active. {s.error}</div>
                ) : (
                  <div className={"sc-status" + (s.last_run?.ok === false ? " failed" : "")}>
                    {status(s)}
                    {!s.running &&
                      s.last_run?.detail &&
                      (s.last_run.needs_accessibility ? (
                        <AccessNeeded />
                      ) : (
                        <pre className="sc-output">{s.last_run.detail}</pre>
                      ))}
                  </div>
                )}
              </div>
              <div className="sc-actions">
                <button
                  className="icon-btn"
                  title="Run now"
                  aria-label={`Run ${s.name || s.command} now`}
                  onClick={() => runShortcut(s.id).catch((e) => setError(String(e)))}
                >
                  <PlayIcon />
                </button>
                <button
                  className="icon-btn"
                  title="Edit"
                  aria-label={`Edit ${s.name || s.command}`}
                  onClick={() =>
                    edit({ id: s.id, name: s.name, trigger: s.trigger, command: s.command })
                  }
                >
                  <EditIcon />
                </button>
                <button
                  className="icon-btn"
                  title="Remove"
                  aria-label={`Remove ${s.name || s.command}`}
                  disabled={busy}
                  onClick={() => remove(s)}
                >
                  <TrashIcon />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {form && (
        <form className="acct-add" onSubmit={submit} key={form.id ?? "new"} ref={reveal}>
          <div className="modal-section-label">{form.id ? "Edit shortcut" : "New shortcut"}</div>
          <Recorder trigger={form.trigger} onRecord={(trigger) => patch({ trigger })} />
          <textarea
            className="acct-input sc-command-input"
            aria-label="Command"
            placeholder="bash ~/scripts/deploy.sh"
            rows={2}
            value={form.command}
            onChange={(e) => patch({ command: e.target.value })}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
          />
          <input
            className="acct-input"
            aria-label="Name"
            placeholder="Name (optional)"
            value={form.name}
            onChange={(e) => patch({ name: e.target.value })}
          />
          <div className="sc-form-actions">
            <button
              className="acct-save"
              type="submit"
              disabled={busy || !form.trigger || !form.command.trim()}
            >
              Save shortcut
            </button>
            {draft && shortcuts && shortcuts.length > 0 && (
              <button className="acct-adopt" type="button" onClick={() => edit(null)}>
                Cancel
              </button>
            )}
          </div>
        </form>
      )}

      {error && (
        <p className="modal-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
