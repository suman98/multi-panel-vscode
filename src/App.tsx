import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Sidebar from "./components/Sidebar";
import ProjectPanel from "./components/ProjectPanel";
import { Resizer } from "./components/Resizer";
import { CloseIcon } from "./components/icons";
import { useStableCallback } from "./hooks";
import {
  checkCodeServer,
  confirmDialog,
  listAccounts,
  loadProjects,
  openExternal,
  openInVscode,
  pickFolder,
  pickImage,
  readImageAsDataUrl,
  revealTerminal,
  saveProjects,
  setVscodeTheme,
  startProject,
  stopProject,
  toggleVscodeSidebar,
} from "./api";
import type { Account, Project, ProjectStatus, Theme } from "./types";
import "./App.css";

// Opened a handful of times per session at most — keep them out of the startup
// bundle and fetch them on first use.
const AccountsDialog = lazy(() =>
  import("./components/AccountsDialog").then((m) => ({ default: m.AccountsDialog })),
);

const ExtrasDialog = lazy(() =>
  import("./components/ExtrasDialog").then((m) => ({ default: m.ExtrasDialog })),
);

const SIDEBAR_MIN = 200;
const SIDEBAR_MAX = 440;

function nameFromPath(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : path;
}

function stored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

/** Index where the favourites block ends (== the first non-favourite). */
function favoritesBoundary(projects: Project[]): number {
  const idx = projects.findIndex((p) => !p.favorite);
  return idx === -1 ? projects.length : idx;
}

function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [ports, setPorts] = useState<Record<string, number>>({});
  const [statuses, setStatuses] = useState<Record<string, ProjectStatus>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [codeServerReady, setCodeServerReady] = useState(true);
  const [flash, setFlash] = useState<string | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(() => stored("mvp.sidebarWidth", 260));
  const [showSidebar, setShowSidebar] = useState(() => stored("mvp.showSidebar", true));
  const [theme, setTheme] = useState<Theme>(() => stored<Theme>("mvp.theme", "dark"));
  // Local best-effort tracking only — VS Code owns this state, not us, and
  // has no way to report it back, so this can drift if a project's sidebar
  // is toggled from inside VS Code itself (e.g. its own ⌘B). Starts true to
  // match a fresh code-server's default (Explorer open).
  const [vscodeSidebarOpen, setVscodeSidebarOpen] = useState<Record<string, boolean>>({});
  const [resizing, setResizing] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [showAccounts, setShowAccounts] = useState(false);
  const [showExtras, setShowExtras] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const loaded = useRef(false);

  // A project counts as open once it has a port, or while it's still coming
  // up — "starting" instances have a spawned code-server worth stopping too.
  const openIds = useMemo(
    () =>
      projects
        .filter((p) => ports[p.id] !== undefined || statuses[p.id] === "starting")
        .map((p) => p.id),
    [projects, ports, statuses],
  );
  const openCount = openIds.length;

  const flashTimer = useRef<number | null>(null);
  const showError = useCallback((msg: string) => {
    setFlash(msg);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    // Long enough to read a path-bearing error; dismissable sooner by hand.
    flashTimer.current = window.setTimeout(() => setFlash(null), 6000);
  }, []);
  const dismissFlash = useCallback(() => {
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    setFlash(null);
  }, []);

  // The sidebar's max width depends on the window; track it (one update per
  // frame at most) instead of reading window.innerWidth during render, which
  // went stale the moment the window was resized.
  useEffect(() => {
    let frame = 0;
    const onResize = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setViewportWidth(window.innerWidth);
      });
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  // Load persisted projects + verify code-server is installed, once on mount.
  useEffect(() => {
    loadProjects()
      .then((p) => {
        setProjects(p);
        // Only arm autosave once a load has actually succeeded — otherwise a
        // transient read failure would let the effect below write an empty
        // list straight over the user's real projects.json.
        loaded.current = true;
      })
      .catch((e) => {
        console.error("failed to load projects", e);
        showError(`Could not load your projects, so changes won't be saved: ${e}`);
      });

    checkCodeServer()
      .then(() => setCodeServerReady(true))
      .catch(() => setCodeServerReady(false));

    listAccounts()
      .then(setAccounts)
      .catch((e) => console.error("failed to load accounts", e));
  }, []);

  // Persist whenever the project list changes (skip the initial load itself).
  // Deliberately an effect, not a side effect inside the state updater: React
  // double-invokes updaters in StrictMode, so anything impure there runs twice.
  useEffect(() => {
    if (!loaded.current) return;
    saveProjects(projects).catch((e) => console.error("failed to save projects", e));
  }, [projects]);

  useEffect(() => remember("mvp.sidebarWidth", sidebarWidth), [sidebarWidth]);
  useEffect(() => remember("mvp.showSidebar", showSidebar), [showSidebar]);

  // Hangs off <html> so the whole document — including the ProjectMenu
  // popover, which portals to <body> — swaps palette at once. Also pushed
  // into every running (and future) embedded VS Code, so they match instead
  // of staying on whatever theme they booted with.
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    remember("mvp.theme", theme);
    setVscodeTheme(theme).catch((e) => console.error("failed to sync VS Code theme", e));
  }, [theme]);

  // WKWebView blocks `window.open` outright — no pop-up permission exists to
  // grant — so a shim injected into every embedded VS Code posts the URL up
  // here instead (see popup_bridge.rs). A link back to one of our own
  // code-server ports means "open this project", so switch panels rather than
  // launching a browser; everything else is a genuinely external link.
  useEffect(() => {
    function onPopup(event: MessageEvent) {
      const data = event.data as { __mvp?: string; url?: unknown } | null;
      if (!data || data.__mvp !== "open-external" || typeof data.url !== "string") return;

      let target: URL;
      try {
        target = new URL(data.url);
      } catch {
        return;
      }

      const isOurs =
        (target.hostname === "127.0.0.1" || target.hostname === "localhost") &&
        Object.values(ports).some((port) => String(port) === target.port);
      if (isOurs) {
        const folder = target.searchParams.get("folder");
        const project = folder ? projects.find((p) => p.path === folder) : undefined;
        if (project) {
          selectProject(project.id, project);
          return;
        }
        // A folder we don't track: the browser at least gets a working VS
        // Code, which is better than swallowing the click.
      }

      openExternal(data.url).catch((e) => showError(String(e)));
    }

    window.addEventListener("message", onPopup);
    return () => window.removeEventListener("message", onPopup);
  }, [ports, projects]);

  const launch = useStableCallback(async (project: Project) => {
    setStatuses((s) => ({ ...s, [project.id]: "starting" }));
    setErrors((e) => {
      const next = { ...e };
      delete next[project.id];
      return next;
    });
    try {
      const port = await startProject(project.id, project.path, project.account_id);
      setPorts((p) => ({ ...p, [project.id]: port }));
      setStatuses((s) => ({ ...s, [project.id]: "running" }));
    } catch (err) {
      setStatuses((s) => ({ ...s, [project.id]: "error" }));
      setErrors((e) => ({ ...e, [project.id]: String(err) }));
    }
  });

  // `project` can be passed directly for a project that isn't in `projects`
  // state yet (React hasn't re-rendered after setProjects); looking it up by
  // id here would silently find nothing and skip launch() forever.
  const selectProject = useStableCallback((id: string, project?: Project) => {
    setSelectedId(id);
    const target = project ?? projects.find((p) => p.id === id);
    if (!target) return;
    // Bump recency on every select, not just a fresh launch, so the sidebar's
    // "Nh ago" reflects when a project was last looked at.
    setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, last_opened: Date.now() } : p)));
    if (!ports[id] && statuses[id] !== "starting") {
      launch(target);
    }
  });

  const addProject = useStableCallback(async () => {
    const path = await pickFolder();
    if (!path) return;
    const existing = projects.find((p) => p.path === path);
    if (existing) {
      selectProject(existing.id, existing);
      return;
    }
    const project: Project = {
      id: crypto.randomUUID(),
      name: nameFromPath(path),
      path,
      favorite: false,
      color: null,
      icon: null,
    };
    setProjects((prev) => [...prev, project]);
    selectProject(project.id, project);
  });

  /** Assign a project to an account. The token is read when code-server is
      spawned, so a project that's already running has to be restarted for the
      switch to mean anything. */
  const setProjectAccount = useStableCallback(async (id: string, accountId: string | null) => {
    const project = projects.find((p) => p.id === id);
    if (!project || (project.account_id ?? null) === accountId) return;

    const updated = { ...project, account_id: accountId };
    setProjects((prev) => prev.map((p) => (p.id === id ? updated : p)));

    if (!ports[id]) return;
    try {
      await stopProject(id);
      setPorts((p) => {
        const next = { ...p };
        delete next[id];
        return next;
      });
      await launch(updated);
    } catch (e) {
      showError(`Could not restart ${project.name} on the new account: ${e}`);
    }
  });

  const removeProject = useStableCallback(async (id: string) => {
    const project = projects.find((p) => p.id === id);
    const label = project ? project.name : "this project";
    const ok = await confirmDialog(`This stops its VS Code instance.`, `Remove "${label}"?`);
    if (!ok) return;

    try {
      await stopProject(id);
    } catch (e) {
      console.error("failed to stop project server", e);
    }

    setProjects((prev) => prev.filter((p) => p.id !== id));
    setPorts((p) => {
      const next = { ...p };
      delete next[id];
      return next;
    });
    setStatuses((s) => {
      const next = { ...s };
      delete next[id];
      return next;
    });
    setSelectedId((current) => (current === id ? null : current));
  });

  /** Tear down every running VS Code at once, keeping the projects themselves. */
  const closeAllProjects = useStableCallback(async () => {
    const ids = openIds;
    if (ids.length === 0) return;
    const ok = await confirmDialog(
      `This stops ${ids.length} running VS Code instance${ids.length === 1 ? "" : "s"}. The projects stay in your list.`,
      ids.length === 1 ? "Close the open project?" : `Close all ${ids.length} open projects?`,
    );
    if (!ok) return;

    const settled = await Promise.allSettled(ids.map((id) => stopProject(id)));
    // Only forget the ones that actually stopped — a failed stop leaves a
    // server up, and marking it idle would hide that.
    const stopped = ids.filter((_, i) => settled[i].status === "fulfilled");
    setPorts((p) => {
      const next = { ...p };
      for (const id of stopped) delete next[id];
      return next;
    });
    setStatuses((s) => {
      const next = { ...s };
      for (const id of stopped) next[id] = "idle";
      return next;
    });

    const failed = ids.length - stopped.length;
    if (failed > 0) showError(`Could not close ${failed} project${failed === 1 ? "" : "s"}.`);
  });

  /** Tear down a project's VS Code without forgetting the project itself. */
  const closeProject = useStableCallback(async (id: string) => {
    try {
      await stopProject(id);
    } catch (e) {
      showError(String(e));
    }
    setPorts((p) => {
      const next = { ...p };
      delete next[id];
      return next;
    });
    setStatuses((s) => ({ ...s, [id]: "idle" }));
  });

  const toggleFavorite = useStableCallback((id: string) => {
    setProjects((prev) => {
      const idx = prev.findIndex((p) => p.id === id);
      if (idx === -1) return prev;
      const next = [...prev];
      const [old] = next.splice(idx, 1);
      // A new object, never a mutation of the one still referenced by `prev`:
      // StrictMode runs this updater twice, and flipping a shared object would
      // toggle it straight back to where it started.
      const proj = { ...old, favorite: !old.favorite };
      // Favourited → bottom of the favourites block; unfavourited → top of the
      // rest. Both land at the favourites/others boundary.
      next.splice(favoritesBoundary(next), 0, proj);
      return next;
    });
  });

  const reorderProjects = useStableCallback((order: string[]) => {
    setProjects((prev) => {
      const rank = new Map(order.map((id, i) => [id, i]));
      return [...prev].sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
    });
  });

  const renameProject = useStableCallback((id: string, name: string) => {
    setProjects((prev) =>
      prev.map((p) => (p.id === id ? { ...p, name: name || nameFromPath(p.path) } : p)),
    );
  });

  const setColor = useStableCallback((id: string, color: string | null) => {
    setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, color } : p)));
  });

  const uploadIcon = useStableCallback(async (id: string) => {
    const src = await pickImage();
    if (!src) return;
    try {
      const icon = await readImageAsDataUrl(src);
      setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, icon } : p)));
    } catch (e) {
      showError(String(e));
    }
  });

  const clearIcon = useStableCallback((id: string) => {
    setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, icon: null } : p)));
  });

  const showTerminal = useStableCallback((path: string) => {
    revealTerminal(path).catch((e) => showError(String(e)));
  });

  const toggleSidebarFor = useStableCallback((id: string, path: string) => {
    setVscodeSidebarOpen((s) => ({ ...s, [id]: !(s[id] ?? true) }));
    toggleVscodeSidebar(path).catch((e) => showError(String(e)));
  });

  const retry = useStableCallback((id: string) => {
    const project = projects.find((p) => p.id === id);
    if (project) launch(project);
  });

  const handleOpenInVscode = useStableCallback(async (id: string) => {
    const project = projects.find((p) => p.id === id);
    if (!project) return;
    try {
      await openInVscode(project.path);
    } catch (e) {
      showError(String(e));
    }
  });

  const openAccounts = useCallback(() => setShowAccounts(true), []);
  const closeAccounts = useCallback(() => setShowAccounts(false), []);
  const openExtras = useCallback(() => setShowExtras(true), []);
  const closeExtras = useCallback(() => setShowExtras(false), []);
  const toggleAppSidebar = useCallback(() => setShowSidebar((v) => !v), []);
  const toggleTheme = useCallback(() => setTheme((t) => (t === "dark" ? "light" : "dark")), []);
  const onResizeStart = useCallback(() => setResizing(true), []);
  const onResizeEnd = useCallback(() => setResizing(false), []);

  const sidebarMax = Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, viewportWidth - 380));
  // A narrower window can leave a remembered width past the new maximum.
  const effectiveSidebarWidth = Math.min(sidebarWidth, sidebarMax);

  return (
    <div className="app">
      {showSidebar && (
        <>
          <Sidebar
            width={effectiveSidebarWidth}
            projects={projects}
            selectedId={selectedId}
            statuses={statuses}
            onSelect={selectProject}
            onClose={closeProject}
            onRemove={removeProject}
            onReorder={reorderProjects}
            onAdd={addProject}
            onCloseAll={closeAllProjects}
            openCount={openCount}
            onToggleFavorite={toggleFavorite}
            onRename={renameProject}
            onColor={setColor}
            onUploadIcon={uploadIcon}
            onClearIcon={clearIcon}
            onOpenInVscode={handleOpenInVscode}
            accounts={accounts}
            onAccount={setProjectAccount}
            onManageAccounts={openAccounts}
            onShowExtras={openExtras}
            codeServerReady={codeServerReady}
          />
          <Resizer
            width={effectiveSidebarWidth}
            min={SIDEBAR_MIN}
            max={sidebarMax}
            onResize={setSidebarWidth}
            onDragStart={onResizeStart}
            onDragEnd={onResizeEnd}
          />
        </>
      )}
      {flash && (
        <div className="notice error" role="alert" key={flash}>
          <span className="notice-text">{flash}</span>
          <button className="notice-close" onClick={dismissFlash} aria-label="Dismiss">
            <CloseIcon size={11} />
          </button>
        </div>
      )}
      <ProjectPanel
        projects={projects}
        selectedId={selectedId}
        ports={ports}
        statuses={statuses}
        errors={errors}
        onRetry={retry}
        onShowTerminal={showTerminal}
        vscodeSidebarOpen={vscodeSidebarOpen}
        onToggleVscodeSidebar={toggleSidebarFor}
        showSidebar={showSidebar}
        onToggleSidebar={toggleAppSidebar}
        onAdd={addProject}
        theme={theme}
        onToggleTheme={toggleTheme}
        accounts={accounts}
        onAccount={setProjectAccount}
        onManageAccounts={openAccounts}
      />
      {resizing && <div className="resize-shield" />}
      {showAccounts && (
        <Suspense fallback={null}>
          <AccountsDialog accounts={accounts} onChange={setAccounts} onClose={closeAccounts} />
        </Suspense>
      )}
      {showExtras && (
        <Suspense fallback={null}>
          <ExtrasDialog onClose={closeExtras} />
        </Suspense>
      )}
    </div>
  );
}

function remember(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private window, non-fatal */
  }
}

export default App;
