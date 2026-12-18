import { memo, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { Account, Project, ProjectStatus, Theme } from "../types";
import { tildePath } from "../format";
import {
  AlertIcon,
  AppSidebarIcon,
  CheckIcon,
  ChevronDownIcon,
  FolderPlusIcon,
  MoonIcon,
  PlusIcon,
  PowerIcon,
  SunIcon,
  TerminalIcon,
} from "./icons";

/** Which Claude account the open project's VS Code is running as. The token is
    read when code-server starts, so picking a different one restarts it. */
function AccountSwitcher({
  project,
  accounts,
  onAccount,
  onManage,
}: {
  project: Project;
  accounts: Account[];
  onAccount: (accountId: string | null) => void;
  onManage: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement | null>(null);
  const current = accounts.find((a) => a.id === project.account_id) ?? null;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const pick = (accountId: string | null) => {
    setOpen(false);
    onAccount(accountId);
  };

  return (
    <div className="acct-switch-wrap" ref={wrap}>
      <button
        className={"acct-switch" + (current ? " assigned" : "")}
        onClick={() => setOpen((v) => !v)}
        title={
          current
            ? `Claude account: ${current.label} (${current.hint})`
            : "Claude account: whoever Claude Code is logged in as"
        }
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span className="acct-switch-dot" />
        <span className="acct-switch-label">{current ? current.label : "Default"}</span>
        <span className="acct-switch-caret">
          <ChevronDownIcon />
        </span>
      </button>

      {open && (
        <div className="acct-switch-menu popover-enter" role="menu">
          <div className="pm-section-label">Claude account</div>
          <button
            className={"pm-item pm-check" + (!project.account_id ? " on" : "")}
            role="menuitemradio"
            aria-checked={!project.account_id}
            onClick={() => pick(null)}
          >
            <span className="pm-tick">{!project.account_id && <CheckIcon />}</span>
            Default (logged-in account)
          </button>
          {accounts.map((a) => (
            <button
              key={a.id}
              className={"pm-item pm-check" + (project.account_id === a.id ? " on" : "")}
              role="menuitemradio"
              aria-checked={project.account_id === a.id}
              onClick={() => pick(a.id)}
              title={a.hint}
            >
              <span className="pm-tick">{project.account_id === a.id && <CheckIcon />}</span>
              {a.label}
            </button>
          ))}
          <div className="pm-sep" />
          <button
            className="pm-item"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onManage();
            }}
          >
            <span className="pm-tick" />
            Manage accounts…
          </button>
        </div>
      )}
    </div>
  );
}

/** VS Code's own Explorer sidebar — distinct from the app's own ☰ (its
    project list), a narrower left strip mirroring VS Code's own glyph. */
function VscodeSidebarIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <rect x="1.5" y="2.5" width="13" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M5 2.8v10.4" stroke="currentColor" strokeWidth="1.3" />
      <rect x="2.4" y="3.4" width="2" height="9.2" rx="0.8" fill="currentColor" opacity="0.55" />
    </svg>
  );
}

/** One embedded VS Code. Memoised so switching projects only flips `hidden`
    on two frames instead of re-rendering (and diffing) every mounted one. */
const VscodeFrame = memo(function VscodeFrame({
  name,
  port,
  path,
  hidden,
}: {
  name: string;
  port: number;
  path: string;
  hidden: boolean;
}) {
  return (
    <iframe
      title={`VS Code — ${name}`}
      src={`http://127.0.0.1:${port}/?folder=${encodeURIComponent(path)}`}
      className="vscode-frame"
      hidden={hidden}
      aria-hidden={hidden}
    />
  );
});

interface ProjectPanelProps {
  projects: Project[];
  selectedId: string | null;
  ports: Record<string, number>;
  statuses: Record<string, ProjectStatus>;
  errors: Record<string, string>;
  onRetry: (id: string) => void;
  onShowTerminal: (path: string) => void;
  /** best-effort — a locally-tracked guess, since VS Code doesn't report its
      own sidebar's open state back to us */
  vscodeSidebarOpen: Record<string, boolean>;
  onToggleVscodeSidebar: (id: string, path: string) => void;
  showSidebar: boolean;
  onToggleSidebar: () => void;
  onAdd: () => void;
  theme: Theme;
  onToggleTheme: () => void;
  accounts: Account[];
  onAccount: (id: string, accountId: string | null) => void;
  onManageAccounts: () => void;
}

export default memo(function ProjectPanel({
  projects,
  selectedId,
  ports,
  statuses,
  errors,
  onRetry,
  onShowTerminal,
  vscodeSidebarOpen,
  onToggleVscodeSidebar,
  showSidebar,
  onToggleSidebar,
  onAdd,
  theme,
  onToggleTheme,
  accounts,
  onAccount,
  onManageAccounts,
}: ProjectPanelProps) {
  const selected = projects.find((p) => p.id === selectedId) ?? null;
  const selectedRunning = !!selected && !!ports[selected.id];
  const selectedSidebarOpen = selected ? (vscodeSidebarOpen[selected.id] ?? true) : true;

  const status = selected ? (statuses[selected.id] ?? "idle") : "idle";

  return (
    <main className="panel">
      <header
        className={"panel-head" + (selected?.color ? " tinted" : "")}
        style={selected?.color ? ({ "--proj-color": selected.color } as CSSProperties) : undefined}
      >
        <button
          className={"icon-btn" + (showSidebar ? " on" : "")}
          onClick={onToggleSidebar}
          title={showSidebar ? "Hide project list" : "Show project list"}
          aria-label={showSidebar ? "Hide project list" : "Show project list"}
          aria-pressed={showSidebar}
        >
          <AppSidebarIcon />
        </button>
        {/* The sidebar's own + button disappears when it's collapsed, so give
            it a way back here instead of stranding the user. */}
        {!showSidebar && (
          <button
            className="icon-btn"
            onClick={onAdd}
            title="Add project folder"
            aria-label="Add project folder"
          >
            <PlusIcon />
          </button>
        )}

        {selected && (
          <div className="panel-head-title" title={selected.path}>
            <span className="panel-head-name">{selected.name}</span>
            <span className="panel-head-path">{tildePath(selected.path)}</span>
          </div>
        )}

        <div className="panel-head-actions">
          {selected && (
            <AccountSwitcher
              project={selected}
              accounts={accounts}
              onAccount={(accountId) => onAccount(selected.id, accountId)}
              onManage={onManageAccounts}
            />
          )}
          {selected && (
            <button
              className={"icon-btn" + (selectedSidebarOpen ? " on" : "")}
              onClick={() => onToggleVscodeSidebar(selected.id, selected.path)}
              disabled={!selectedRunning}
              title="Toggle VS Code's sidebar"
              aria-label="Toggle VS Code's sidebar"
              aria-pressed={selectedSidebarOpen}
            >
              <VscodeSidebarIcon />
            </button>
          )}
          {selected && (
            <button
              className="terminal-btn"
              onClick={() => onShowTerminal(selected.path)}
              disabled={!selectedRunning}
              title="Open the integrated terminal"
            >
              <TerminalIcon size={13} />
              <span className="terminal-btn-label">Terminal</span>
            </button>
          )}
          <button
            className="icon-btn"
            onClick={onToggleTheme}
            title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            {theme === "dark" ? <SunIcon /> : <MoonIcon />}
          </button>
        </div>
      </header>

      <div className="panel-body">
        {/* Every project that has ever been started keeps its iframe mounted
            (just hidden) so switching projects doesn't reload/lose VS Code
            state — open tabs, terminals, unsaved edits. */}
        {projects.map((p) => {
          const port = ports[p.id];
          if (!port) return null;
          return (
            <VscodeFrame
              key={p.id}
              name={p.name}
              port={port}
              path={p.path}
              hidden={p.id !== selectedId}
            />
          );
        })}

        {!selected && (
          <div className="panel-empty">
            <span className="panel-empty-icon">
              <FolderPlusIcon size={22} />
            </span>
            <h2 className="panel-empty-title">
              {projects.length ? "Pick a project" : "Add your first project"}
            </h2>
            <p className="panel-empty-text">
              {projects.length
                ? "Choose one from the list to open it in its own VS Code. Projects you've opened stay running in the background."
                : "Each project folder gets its own VS Code, running side by side in this window."}
            </p>
            {!projects.length && (
              <button className="btn btn-primary" onClick={onAdd}>
                <PlusIcon size={13} />
                Add project folder
              </button>
            )}
          </div>
        )}

        {selected && !ports[selected.id] && (
          <div className="panel-empty" aria-live="polite">
            {status === "error" ? (
              <>
                <span className="panel-empty-icon danger">
                  <AlertIcon size={22} />
                </span>
                <h2 className="panel-empty-title">VS Code didn't start</h2>
                <p className="panel-error">{errors[selected.id] ?? "Failed to start."}</p>
                <button className="btn btn-primary" onClick={() => onRetry(selected.id)}>
                  Try again
                </button>
              </>
            ) : status === "starting" ? (
              <>
                <span className="spinner" aria-hidden="true" />
                <h2 className="panel-empty-title">Starting VS Code</h2>
                <p className="panel-empty-text">
                  Opening <strong>{selected.name}</strong>. The first launch can take a few seconds.
                </p>
              </>
            ) : (
              // Idle with no server: the project was closed (✕ / Close all)
              // while still selected. Nothing is starting, so don't spin —
              // offer to start it again instead.
              <>
                <span className="panel-empty-icon">
                  <PowerIcon size={22} />
                </span>
                <h2 className="panel-empty-title">VS Code is closed</h2>
                <p className="panel-empty-text">
                  <strong>{selected.name}</strong> isn't running. Start it again to pick up where
                  you left off.
                </p>
                <button className="btn btn-primary" onClick={() => onRetry(selected.id)}>
                  Start VS Code
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </main>
  );
});
