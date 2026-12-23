export interface Project {
  id: string;
  name: string;
  path: string;
  favorite?: boolean;
  /** hex accent colour chosen by the user, e.g. "#f38ec4" */
  color?: string | null;
  /** custom icon as a `data:image/png;base64,…` URL */
  icon?: string | null;
  /** ms epoch of the last time this project was selected */
  last_opened?: number | null;
  /** registered Claude account this project's VS Code runs as; unset means
      Claude Code's own keychain login */
  account_id?: string | null;
}

/** A registered Claude account. The token itself lives in the login keychain
    and never reaches the frontend — only this masked `hint` does. */
export interface Account {
  id: string;
  label: string;
  hint: string;
}

/** The combination that fires a shortcut. `code` is a `KeyboardEvent.code`;
    `button` is 0 left, 1 right, 2 middle, 3+ side buttons (macOS numbering,
    not the DOM's). */
export type Trigger = {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
} & ({ kind: "key"; code: string } | { kind: "mouse"; button: number });

/** A system-wide shortcut that runs a bash command. */
export interface Shortcut {
  id: string;
  name: string;
  trigger: Trigger;
  command: string;
  /** set when the OS refused the combination, so it isn't active */
  error: string | null;
  running: boolean;
  /** `detail` says why it failed; empty on success */
  last_run: { at: number; ok: boolean; detail: string; needs_accessibility: boolean } | null;
}

export type ProjectStatus = "idle" | "starting" | "running" | "error";

export type Theme = "dark" | "light";
