import { createPortal } from "react-dom";
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, MutableRefObject } from "react";
import type { Account, Project, ProjectStatus } from "../types";
import { parentPath, relativeTime } from "../format";
import { useMinuteTick, useStableCallback, whenIdle } from "../hooks";
import { BoltIcon, CheckIcon, CloseIcon, MoreIcon, PlusIcon, SearchIcon, SortIcon, StarIcon } from "./icons";

// The options popover (with its colour picker) is only needed once a ⋯ is
// clicked. Split it out of the startup bundle, then warm the chunk while the
// app is idle so the first click still opens instantly.
const loadProjectMenu = () => import("./ProjectMenu");
const ProjectMenu = lazy(() => loadProjectMenu().then((m) => ({ default: m.ProjectMenu })));

interface SidebarProps {
  width: number;
  projects: Project[];
  selectedId: string | null;
  statuses: Record<string, ProjectStatus>;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onRemove: (id: string) => void;
  onReorder: (order: string[]) => void;
  onAdd: () => void;
  onCloseAll: () => void;
  /** how many projects currently have a VS Code instance up */
  openCount: number;
  onToggleFavorite: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onColor: (id: string, color: string | null) => void;
  onUploadIcon: (id: string) => void;
  onClearIcon: (id: string) => void;
  onOpenInVscode: (id: string) => void;
  accounts: Account[];
  onAccount: (id: string, accountId: string | null) => void;
  onManageAccounts: () => void;
  onShowExtras: () => void;
  codeServerReady: boolean;
}

const statusTitle: Record<ProjectStatus, string> = {
  idle: "Not started",
  starting: "Starting VS Code…",
  running: "Running",
  error: "Failed to start",
};

type GroupKey = "fav" | "other" | "results";

interface Group {
  key: GroupKey;
  label: string;
  items: Project[];
}

const isOpen = (s: ProjectStatus | undefined) => s === "running" || s === "starting";

export type SortMode = "manual" | "recent" | "name";

const SORT_LABELS: Record<SortMode, string> = {
  manual: "Manual order",
  recent: "Recently opened",
  name: "Name",
};

/** Shown next to the icon so a non-manual sort is visible at a glance. */
const SORT_SHORT: Record<SortMode, string> = { manual: "", recent: "Recent", name: "A–Z" };

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Order a list for display. "manual" is the array order (what dragging
    edits); the others are views over it and never touch the saved order.
    Array.sort is stable, so ties — e.g. never-opened projects under
    "recent" — keep their manual order. */
function sortProjects(list: Project[], mode: SortMode): Project[] {
  if (mode === "recent") {
    return [...list].sort((a, b) => (b.last_opened ?? 0) - (a.last_opened ?? 0));
  }
  if (mode === "name") return [...list].sort((a, b) => byName.compare(a.name, b.name));
  return list;
}

function buildGroups(
  projects: Project[],
  query: string,
  openOnly: boolean,
  statuses: Record<string, ProjectStatus>,
  sort: SortMode,
): Group[] {
  const q = query.trim().toLowerCase();
  if (openOnly) {
    const open = projects.filter(
      (p) =>
        isOpen(statuses[p.id]) &&
        (!q || p.name.toLowerCase().includes(q) || p.path.toLowerCase().includes(q)),
    );
    return open.length ? [{ key: "results", label: "Open", items: sortProjects(open, sort) }] : [];
  }
  if (q) {
    const matches = projects.filter(
      (p) => p.name.toLowerCase().includes(q) || p.path.toLowerCase().includes(q),
    );
    return matches.length
      ? [{ key: "results", label: "Results", items: sortProjects(matches, sort) }]
      : [];
  }
  // Favourites always keep their own hand-dragged order and float to the
  // top; the chosen sort applies to the rest of the list.
  const favorites = projects.filter((p) => p.favorite);
  const others = sortProjects(
    projects.filter((p) => !p.favorite),
    sort,
  );
  const groups: Group[] = [];
  if (favorites.length) groups.push({ key: "fav", label: "Favourites", items: favorites });
  if (others.length) groups.push({ key: "other", label: "Projects", items: others });
  return groups;
}

function readSort(): SortMode {
  try {
    const v = localStorage.getItem("mvp.sort");
    return v === "recent" || v === "name" ? v : "manual";
  } catch {
    return "manual";
  }
}

/** Header control: pick how the (non-favourite) project list is ordered. */
function SortMenu({ value, onChange }: { value: SortMode; onChange: (m: SortMode) => void }) {
  // Where to draw the menu, or null when closed. It portals to <body> with
  // fixed coordinates: inside the scrolling list (and the sidebar's paint
  // containment) it would be clipped whenever the Projects heading sits low.
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  const menu = useRef<HTMLDivElement | null>(null);
  const open = at !== null;

  const toggle = () => {
    if (open || !button.current) return setAt(null);
    const r = button.current.getBoundingClientRect();
    const width = 200;
    const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8));
    const below = r.bottom + 6;
    // Flip above the button when the menu (~180px) wouldn't fit below.
    const top = below + 180 > window.innerHeight - 8 ? Math.max(8, r.top - 6 - 180) : below;
    setAt({ top, left });
  };

  useEffect(() => {
    if (!open) return;
    const close = () => setAt(null);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !button.current?.contains(t)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    // The anchor moves with the list; a stranded menu is worse than a closed one.
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <>
      <button
        ref={button}
        className={"sort-btn" + (value !== "manual" ? " on" : "")}
        onClick={toggle}
        title={`Sort: ${SORT_LABELS[value]}`}
        aria-label={`Sort projects (currently ${SORT_LABELS[value]})`}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <SortIcon size={12} />
        {value !== "manual" && <span className="sort-btn-label">{SORT_SHORT[value]}</span>}
      </button>
      {at &&
        createPortal(
        <div
          className="sort-menu popover-enter"
          role="menu"
          ref={menu}
          style={{ top: at.top, left: at.left }}
        >
          <div className="pm-section-label">Sort projects by</div>
          {(Object.keys(SORT_LABELS) as SortMode[]).map((m) => (
            <button
              key={m}
              className={"pm-item pm-check" + (value === m ? " on" : "")}
              role="menuitemradio"
              aria-checked={value === m}
              onClick={() => {
                onChange(m);
                setAt(null);
              }}
            >
              <span className="pm-tick">{value === m && <CheckIcon />}</span>
              {SORT_LABELS[m]}
            </button>
          ))}
          <p className="sort-note">Favourites always keep their own order.</p>
        </div>,
          document.body,
        )}
    </>
  );
}

function GripIcon() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
      <g fill="currentColor">
        <circle cx="6" cy="4" r="1.15" />
        <circle cx="10" cy="4" r="1.15" />
        <circle cx="6" cy="8" r="1.15" />
        <circle cx="10" cy="8" r="1.15" />
        <circle cx="6" cy="12" r="1.15" />
        <circle cx="10" cy="12" r="1.15" />
      </g>
    </svg>
  );
}

/** Stacked editor windows with an ✕ on the front one — "close every open one". */
function CloseAllIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="13"
      height="13"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M6.1 2.3h5.6a2 2 0 0 1 2 2v5.6" opacity="0.6" />
      <rect x="2.3" y="4.6" width="7.6" height="7.6" rx="1.7" />
      <path d="M4.7 7l2.8 2.8M7.5 7L4.7 9.8" />
    </svg>
  );
}

/** Stacked editor windows with a live dot — "show only the open ones". */
function OpenOnlyIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="13"
      height="13"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M6.1 2.3h5.6a2 2 0 0 1 2 2v5.6" opacity="0.6" />
      <rect x="2.3" y="4.6" width="7.6" height="7.6" rx="1.7" />
      <circle cx="6.1" cy="8.4" r="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

const DRAG_THRESHOLD = 4;
const EDGE_ZONE = 48; // px from list edge where auto-scroll kicks in
const EDGE_SPEED = 16; // max px per frame
const SHIFT_EASE = "transform 180ms cubic-bezier(0.2, 0.75, 0.3, 1)";

interface DragState {
  id: string;
  group: GroupKey;
  pointerId: number;
  handle: HTMLElement;
  startX: number;
  startY: number;
  startContentY: number;
  active: boolean;
  index: number;
  order: string[];
  /** original layout centres, in list-content space (survives scrolling) */
  centers: number[];
  height: number;
  target: number;
  clientY: number;
  frame: number | null;
}

/** Move focus to a row from the keyboard. WebKit only paints :focus-visible
    for script-moved focus if the *previous* focus came from the keyboard, so
    arrowing out of a mouse-clicked search box showed no ring at all. Mark the
    row explicitly instead, and clear the mark when focus leaves. */
function focusRow(el: HTMLElement) {
  el.dataset.kbd = "";
  el.addEventListener("blur", () => delete el.dataset.kbd, { once: true });
  el.focus({ focusVisible: true } as FocusOptions);
}

interface RowProps {
  project: Project;
  group: GroupKey;
  status: ProjectStatus;
  selected: boolean;
  dragging: boolean;
  dndIdle: boolean;
  canDrag: boolean;
  menuOpen: boolean;
  /** minute tick — only here so "5m ago" re-renders as time passes */
  now: number;
  rowEls: MutableRefObject<Map<string, HTMLDivElement>>;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onMenu: (id: string, anchor: HTMLElement) => void;
  onHandlePointerDown: (e: React.PointerEvent<HTMLElement>, p: Project, group: GroupKey) => void;
  onRowKeyDown: (e: React.KeyboardEvent<HTMLDivElement>, id: string) => void;
}

/** One project row. Memoised: typing in search, resizing the sidebar, or a
    status change on some other project no longer re-renders every row. */
const ProjectRow = memo(function ProjectRow({
  project: p,
  group,
  status,
  selected,
  dragging,
  dndIdle,
  canDrag,
  menuOpen,
  rowEls,
  onSelect,
  onClose,
  onMenu,
  onHandlePointerDown,
  onRowKeyDown,
}: RowProps) {
  const running = status === "running" || status === "starting";
  const id = p.id;
  // React 19 ref cleanup: register once per id instead of the detach/attach
  // churn an inline ref callback causes on every render.
  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return;
      const map = rowEls.current;
      map.set(id, el);
      return () => {
        if (map.get(id) === el) map.delete(id);
      };
    },
    [id, rowEls],
  );

  return (
    <div
      ref={ref}
      className={
        "project-item" +
        (selected ? " project-item-selected" : "") +
        (dragging ? " dragging" : "") +
        (dndIdle ? " dnd-idle" : "")
      }
      style={p.color ? ({ "--proj-color": p.color } as CSSProperties) : undefined}
      onClick={() => onSelect(id)}
      onKeyDown={(e) => onRowKeyDown(e, id)}
      role="button"
      tabIndex={0}
      aria-current={selected ? "true" : undefined}
      aria-label={`${p.name}, ${statusTitle[status]}`}
      title={p.path}
      data-id={id}
    >
      <span
        className={"drag-handle" + (canDrag ? "" : " off")}
        aria-hidden="true"
        onPointerDown={(e) => onHandlePointerDown(e, p, group)}
        onClick={(e) => e.stopPropagation()}
      >
        <GripIcon />
      </span>
      <span className="avatar" aria-hidden="true">
        {p.icon ? (
          <img className="avatar-img" src={p.icon} alt="" draggable={false} decoding="async" />
        ) : (
          p.name.slice(0, 1).toUpperCase()
        )}
        <span className={"status-dot " + status} title={statusTitle[status]} />
      </span>
      <div className="project-info">
        <div className="project-name">
          {p.favorite && (
            <span className="fav-star" aria-label="Favourite">
              <StarIcon size={10} filled />
            </span>
          )}
          <span className="project-name-text">{p.name}</span>
        </div>
        <div className="project-path">{parentPath(p.path)}</div>
      </div>

      {running ? (
        <span className="when-slot">
          <span className={"when" + (status === "starting" ? " starting" : "")}>
            {status === "starting" ? "starting" : "open"}
          </span>
          <button
            className="close-proj"
            onClick={(e) => {
              e.stopPropagation();
              onClose(id);
            }}
            title={`Close ${p.name}`}
            aria-label={`Close ${p.name}`}
          >
            <CloseIcon size={10} />
          </button>
        </span>
      ) : (
        <span className="when-slot">
          <span className="when idle">{p.last_opened ? relativeTime(p.last_opened) : ""}</span>
        </span>
      )}

      <button
        className={"row-menu" + (menuOpen ? " open" : "")}
        onClick={(e) => {
          e.stopPropagation();
          onMenu(id, e.currentTarget);
        }}
        onPointerEnter={loadProjectMenu}
        aria-label={`Options for ${p.name}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
      >
        <MoreIcon />
      </button>
    </div>
  );
});

export default memo(function Sidebar({
  width,
  projects,
  selectedId,
  statuses,
  onSelect,
  onClose,
  onRemove,
  onReorder,
  onAdd,
  onCloseAll,
  openCount,
  onToggleFavorite,
  onRename,
  onColor,
  onUploadIcon,
  onClearIcon,
  onOpenInVscode,
  accounts,
  onAccount,
  onManageAccounts,
  onShowExtras,
  codeServerReady,
}: SidebarProps) {
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const [openOnly, setOpenOnly] = useState(false);
  const [sort, setSort] = useState<SortMode>(readSort);
  useEffect(() => {
    try {
      localStorage.setItem("mvp.sort", sort);
    } catch {
      /* non-fatal */
    }
  }, [sort]);
  const groups = useMemo(
    () => buildGroups(projects, query, openOnly, statuses, sort),
    [projects, query, openOnly, statuses, sort],
  );
  const menuProject = menu ? projects.find((p) => p.id === menu.id) ?? null : null;
  const canDrag = !query.trim() && !openOnly;

  // ── pointer-based drag reorder (WKWebView has no usable HTML5 DnD) ──────────
  // The dragged row follows the pointer 1:1 while its neighbours slide out of
  // the way, so the list reads like a native sortable list rather than a
  // drop-line indicator.
  const [dragId, setDragId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const rowEls = useRef(new Map<string, HTMLDivElement>());
  const drag = useRef<DragState | null>(null);

  const groupsRef = useRef(groups);
  groupsRef.current = groups;

  const rowEl = (id: string) => rowEls.current.get(id) ?? null;

  const contentY = useCallback((clientY: number) => {
    const list = listRef.current;
    if (!list) return clientY;
    return clientY - list.getBoundingClientRect().top + list.scrollTop;
  }, []);

  /** Position the dragged row under the pointer and shift its neighbours. */
  const paint = useCallback(() => {
    const d = drag.current;
    if (!d || !d.active) return;
    d.frame = null;

    const dragged = rowEl(d.id);
    if (!dragged) return;

    const first = d.centers[0];
    const last = d.centers[d.centers.length - 1];
    const raw = contentY(d.clientY) - d.startContentY;
    const dy = Math.max(first - d.centers[d.index], Math.min(last - d.centers[d.index], raw));
    dragged.style.transform = `translate3d(0, ${dy}px, 0)`;

    const center = d.centers[d.index] + dy;
    let target = 0;
    for (let j = 0; j < d.centers.length; j++) {
      if (j !== d.index && d.centers[j] < center) target++;
    }
    d.target = target;

    for (let j = 0; j < d.order.length; j++) {
      if (j === d.index) continue;
      const el = rowEl(d.order[j]);
      if (!el) continue;
      let shift = 0;
      if (j > d.index && j <= target) shift = -d.height;
      else if (j < d.index && j >= target) shift = d.height;
      el.style.transform = shift ? `translate3d(0, ${shift}px, 0)` : "";
    }
  }, [contentY]);

  const schedule = useCallback(() => {
    const d = drag.current;
    if (!d || !d.active || d.frame !== null) return;
    d.frame = requestAnimationFrame(() => paint());
  }, [paint]);

  /** Scroll the list when the pointer sits near its top/bottom edge. */
  const autoScroll = useCallback(() => {
    const d = drag.current;
    const list = listRef.current;
    if (!d || !d.active || !list) return;
    const r = list.getBoundingClientRect();
    let delta = 0;
    if (d.clientY < r.top + EDGE_ZONE) {
      delta = -EDGE_SPEED * Math.min(1, (r.top + EDGE_ZONE - d.clientY) / EDGE_ZONE);
    } else if (d.clientY > r.bottom - EDGE_ZONE) {
      delta = EDGE_SPEED * Math.min(1, (d.clientY - (r.bottom - EDGE_ZONE)) / EDGE_ZONE);
    }
    if (delta) {
      const before = list.scrollTop;
      list.scrollTop = before + delta;
      if (list.scrollTop !== before) paint();
    }
    requestAnimationFrame(autoScroll);
  }, [paint]);

  const startDrag = useCallback(
    (d: DragState) => {
      const items = groupsRef.current.find((g) => g.key === d.group)?.items ?? [];
      const list = listRef.current;
      if (items.length < 2 || !list) return false;

      const order = items.map((p) => p.id);
      const index = order.indexOf(d.id);
      if (index < 0) return false;

      const listTop = list.getBoundingClientRect().top;
      const centers: number[] = [];
      let height = 0;
      for (const id of order) {
        const el = rowEl(id);
        if (!el) return false;
        const r = el.getBoundingClientRect();
        centers.push(r.top - listTop + list.scrollTop + r.height / 2);
        height = r.height;
      }
      // Row pitch, not row height — rows may be separated by margins.
      if (centers.length > 1) height = centers[1] - centers[0];

      d.active = true;
      d.order = order;
      d.index = index;
      d.centers = centers;
      d.height = height;
      d.target = index;

      for (let j = 0; j < order.length; j++) {
        const el = rowEl(order[j]);
        if (el) el.style.transition = j === index ? "none" : SHIFT_EASE;
      }
      document.body.classList.add("dnd-active");
      setDragId(d.id);
      requestAnimationFrame(autoScroll);
      paint();
      return true;
    },
    [autoScroll, paint],
  );

  const finishDrag = useCallback(() => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.frame !== null) cancelAnimationFrame(d.frame);
    try {
      d.handle.releasePointerCapture(d.pointerId);
    } catch {
      /* pointer already gone */
    }
    if (!d.active) return;

    document.body.classList.remove("dnd-active");
    for (const id of d.order) {
      const el = rowEl(id);
      if (!el) continue;
      el.style.transition = "";
      el.style.transform = "";
    }
    setDragId(null);

    if (d.target !== d.index) {
      const ids = d.order.filter((x) => x !== d.id);
      ids.splice(d.target, 0, d.id);
      const other = (key: GroupKey) =>
        groupsRef.current.find((g) => g.key === key)?.items.map((p) => p.id) ?? [];
      const favIds = d.group === "fav" ? ids : other("fav");
      const otherIds = d.group === "other" ? ids : other("other");
      onReorder([...favIds, ...otherIds]);
    }
  }, [onReorder]);

  useEffect(() => {
    function onMove(e: PointerEvent) {
      const d = drag.current;
      if (!d || e.pointerId !== d.pointerId) return;
      d.clientY = e.clientY;

      if (!d.active) {
        if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < DRAG_THRESHOLD) return;
        if (!startDrag(d)) {
          drag.current = null;
          return;
        }
      }
      e.preventDefault();
      schedule();
    }

    function onUp(e: PointerEvent) {
      if (drag.current && e.pointerId !== drag.current.pointerId) return;
      finishDrag();
    }

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && drag.current) {
        const d = drag.current;
        d.target = d.index; // snap back, no reorder
        finishDrag();
      }
    }

    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [finishDrag, schedule, startDrag]);

  const now = useMinuteTick();
  useEffect(() => whenIdle(() => void loadProjectMenu()), []);

  const onMenu = useCallback((id: string, anchor: HTMLElement) => {
    setMenu((m) => (m?.id === id ? null : { id, anchor }));
  }, []);
  const closeMenu = useCallback(() => setMenu(null), []);

  /** Arrow keys walk the visible rows; Enter/Space opens the focused one. */
  const onRowKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>, id: string) => {
      if (e.target !== e.currentTarget) return; // keys inside row buttons
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onSelect(id);
        return;
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End")
        return;
      const rows = Array.from(
        listRef.current?.querySelectorAll<HTMLElement>(".project-item") ?? [],
      );
      const i = rows.indexOf(e.currentTarget);
      const next =
        e.key === "Home"
          ? rows[0]
          : e.key === "End"
            ? rows[rows.length - 1]
            : rows[i + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) {
        e.preventDefault();
        focusRow(next);
      }
    },
    [onSelect],
  );

  const onHandlePointerDown = useStableCallback((e: React.PointerEvent<HTMLElement>, p: Project, group: GroupKey) => {
    if (!canDrag || (group !== "fav" && sort !== "manual") || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    drag.current = {
      id: p.id,
      group,
      pointerId: e.pointerId,
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startContentY: contentY(e.clientY),
      active: false,
      index: 0,
      order: [],
      centers: [],
      height: 0,
      target: 0,
      clientY: e.clientY,
      frame: null,
    };
  });

  return (
    <aside className="sidebar" style={{ width }}>
      <div className="sidebar-header">
        <h1 className="sidebar-title">Projects</h1>
        <button
          className="hdr-btn hdr-extras"
          onClick={onShowExtras}
          title="Extras"
          aria-label="Extras"
          aria-haspopup="dialog"
        >
          <BoltIcon />
        </button>
        <div className="sidebar-actions">
          <button
            className={"hdr-btn hdr-toggle" + (openOnly ? " active" : "")}
            onClick={() => setOpenOnly((v) => !v)}
            aria-pressed={openOnly}
            title={openOnly ? "Show all projects" : `Show only open projects (${openCount})`}
            aria-label="Show only open projects"
          >
            <OpenOnlyIcon />
            {openCount > 0 && <span className="hdr-count">{openCount}</span>}
          </button>
          <button
            className="hdr-btn"
            onClick={onCloseAll}
            disabled={openCount === 0}
            title={
              openCount === 0
                ? "No open projects"
                : `Close all ${openCount} open project${openCount === 1 ? "" : "s"}`
            }
            aria-label="Close all open projects"
          >
            <CloseAllIcon />
          </button>
          <button
            className="add-btn"
            onClick={onAdd}
            title="Add project folder"
            aria-label="Add project folder"
          >
            <PlusIcon size={13} />
          </button>
        </div>
      </div>

      {!codeServerReady && (
        <div className="banner banner-error">
          code-server not found.
          <br />
          Run <code>brew install code-server</code>, then restart the app.
        </div>
      )}

      {projects.length > 0 && (
        <div className="searchwrap">
          <span className="search-icon">
            <SearchIcon />
          </span>
          <input
            className="search"
            type="search"
            aria-label="Search projects"
            placeholder="Search projects…"
            // WKWebView hangs macOS text services (autocorrect, inline
            // predictions) off a focused input; while a suggestion is pending,
            // the next click elsewhere is spent dismissing it, so picking a
            // search result took two clicks. A search box wants none of them.
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            {...{ writingsuggestions: "false" }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                setQuery("");
              } else if (e.key === "ArrowDown") {
                // Hop straight from the search box into the results.
                const first = listRef.current?.querySelector<HTMLElement>(".project-item");
                if (first) {
                  e.preventDefault();
                  focusRow(first);
                }
              }
            }}
          />
          {query && (
            <button className="clear-btn" onClick={() => setQuery("")} aria-label="Clear search">
              <CloseIcon size={10} />
            </button>
          )}
        </div>
      )}

      <div className="project-list" ref={listRef}>
        {projects.length === 0 && (
          <div className="empty-sidebar">
            <p>No projects yet.</p>
            <button className="btn btn-quiet" onClick={onAdd}>
              <PlusIcon size={12} />
              Add a folder
            </button>
          </div>
        )}
        {projects.length > 0 && groups.length === 0 && (
          <div className="empty-sidebar">
            {openOnly && !query.trim()
              ? "No open projects."
              : `No ${openOnly ? "open projects match" : "matches for"} “${query}”.`}
          </div>
        )}

        {groups.map((group) => (
          <section key={group.key} aria-label={group.label}>
            <div className="group-head">
              <h2 className="group-label">
                {group.label}
                <span className="group-count">{group.items.length}</span>
              </h2>
              {/* The sort applies to this list, so its control sits on it. */}
              {group.key !== "fav" && <SortMenu value={sort} onChange={setSort} />}
            </div>
            {group.items.map((p) => (
              <ProjectRow
                key={p.id}
                project={p}
                group={group.key}
                status={statuses[p.id] ?? "idle"}
                selected={p.id === selectedId}
                dragging={dragId === p.id}
                dndIdle={!!dragId && dragId !== p.id}
                // Dragging edits the manual order, so it's only offered where
                // that order is what's on screen: favourites always, the rest
                // only while sorted manually.
                canDrag={canDrag && (group.key === "fav" || sort === "manual")}
                menuOpen={menu?.id === p.id}
                now={now}
                rowEls={rowEls}
                onSelect={onSelect}
                onClose={onClose}
                onMenu={onMenu}
                onHandlePointerDown={onHandlePointerDown}
                onRowKeyDown={onRowKeyDown}
              />
            ))}
          </section>
        ))}
      </div>

      {menu && menuProject && (
        <Suspense fallback={null}>
        <ProjectMenu
          project={menuProject}
          anchor={menu.anchor}
          onClose={closeMenu}
          onToggleFavorite={() => {
            setMenu(null);
            onToggleFavorite(menuProject.id);
          }}
          onRename={(name) => {
            setMenu(null);
            onRename(menuProject.id, name);
          }}
          onColor={(c) => onColor(menuProject.id, c)}
          onUploadIcon={() => {
            setMenu(null);
            onUploadIcon(menuProject.id);
          }}
          onClearIcon={() => {
            setMenu(null);
            onClearIcon(menuProject.id);
          }}
          onRemove={() => {
            setMenu(null);
            onRemove(menuProject.id);
          }}
          onOpenInVscode={() => {
            setMenu(null);
            onOpenInVscode(menuProject.id);
          }}
          accounts={accounts}
          onAccount={(accountId) => {
            setMenu(null);
            onAccount(menuProject.id, accountId);
          }}
          onManageAccounts={() => {
            setMenu(null);
            onManageAccounts();
          }}
        />
        </Suspense>
      )}
    </aside>
  );
});
