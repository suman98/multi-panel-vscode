import type { ReactNode, SVGProps } from "react";

/** One stroke icon family: 16-unit grid, 1.4 stroke, round joins — the same
    weight as the hand-drawn header glyphs, so nothing reads as a stray emoji
    or font glyph next to them. */
function Icon({
  size = 14,
  children,
  ...rest
}: { size?: number; children: ReactNode } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

type P = { size?: number };

export const PlusIcon = ({ size }: P) => (
  <Icon size={size}>
    <path d="M8 3.2v9.6M3.2 8h9.6" />
  </Icon>
);

export const CloseIcon = ({ size = 12 }: P) => (
  <Icon size={size}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </Icon>
);

export const MoreIcon = ({ size }: P) => (
  <Icon size={size}>
    <circle cx="3.6" cy="8" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="8" cy="8" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="12.4" cy="8" r="0.9" fill="currentColor" stroke="none" />
  </Icon>
);

/** The app's own project list — a wide left pane, versus VS Code's narrow one. */
export const AppSidebarIcon = ({ size }: P) => (
  <Icon size={size}>
    <rect x="1.8" y="2.6" width="12.4" height="10.8" rx="2" />
    <path d="M6.4 2.9v10.2" />
  </Icon>
);

export const SunIcon = ({ size }: P) => (
  <Icon size={size}>
    <circle cx="8" cy="8" r="2.7" />
    <path d="M8 1.6v1.5M8 12.9v1.5M1.6 8h1.5M12.9 8h1.5M3.5 3.5l1 1M11.5 11.5l1 1M3.5 12.5l1-1M11.5 4.5l1-1" />
  </Icon>
);

export const MoonIcon = ({ size }: P) => (
  <Icon size={size}>
    <path d="M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.6 5.6 0 1 0 6.8 6.8z" />
  </Icon>
);

export const TerminalIcon = ({ size }: P) => (
  <Icon size={size}>
    <rect x="1.8" y="2.6" width="12.4" height="10.8" rx="2" />
    <path d="M4.6 6.2l2 1.8-2 1.8M8.4 10h3" />
  </Icon>
);

export const SearchIcon = ({ size = 13 }: P) => (
  <Icon size={size}>
    <circle cx="7" cy="7" r="4.2" />
    <path d="M10.2 10.2l3.4 3.4" />
  </Icon>
);

export const StarIcon = ({ size = 12, filled = false }: P & { filled?: boolean }) => (
  <Icon size={size} fill={filled ? "currentColor" : "none"}>
    <path d="M8 2.2l1.75 3.6 3.95.55-2.88 2.75.7 3.9L8 11.15 4.48 13l.7-3.9L2.3 6.35l3.95-.55z" />
  </Icon>
);

export const CheckIcon = ({ size = 12 }: P) => (
  <Icon size={size}>
    <path d="M3.4 8.4l3 3 6.2-6.6" />
  </Icon>
);

export const ChevronDownIcon = ({ size = 10 }: P) => (
  <Icon size={size}>
    <path d="M4 6l4 4 4-4" />
  </Icon>
);

export const NoColorIcon = ({ size = 12 }: P) => (
  <Icon size={size}>
    <circle cx="8" cy="8" r="5.2" />
    <path d="M4.4 11.6l7.2-7.2" />
  </Icon>
);

export const FolderPlusIcon = ({ size = 20 }: P) => (
  <Icon size={size}>
    <path d="M1.8 4.4a1.4 1.4 0 0 1 1.4-1.4h2.9l1.5 1.6h5.2a1.4 1.4 0 0 1 1.4 1.4v6.2a1.4 1.4 0 0 1-1.4 1.4H3.2a1.4 1.4 0 0 1-1.4-1.4z" />
    <path d="M8 7v4M6 9h4" />
  </Icon>
);

export const SortIcon = ({ size = 13 }: P) => (
  <Icon size={size}>
    <path d="M4.5 3v10M2.4 10.9l2.1 2.1 2.1-2.1" />
    <path d="M8.6 4h5M8.6 7h3.6M8.6 10h2.2" />
  </Icon>
);

export const PowerIcon = ({ size = 20 }: P) => (
  <Icon size={size}>
    <path d="M8 2.2v5.2" />
    <path d="M4.6 4.4a5 5 0 1 0 6.8 0" />
  </Icon>
);

export const AlertIcon =({ size = 20 }: P) => (
  <Icon size={size}>
    <path d="M8 2.2l6.2 11H1.8z" />
    <path d="M8 6.6v3M8 11.4v.01" />
  </Icon>
);

export const BoltIcon = ({ size }: P) => (
  <Icon size={size}>
    <path d="M9.2 1.8L3.4 9h3.9l-.6 5.2L12.6 7H8.6z" />
  </Icon>
);

export const PlayIcon = ({ size }: P) => (
  <Icon size={size}>
    <path d="M5 3.2l7.6 4.8L5 12.8z" />
  </Icon>
);

export const EditIcon = ({ size }: P) => (
  <Icon size={size}>
    <path d="M10.9 2.9l2.2 2.2-7.6 7.6-2.9.7.7-2.9z" />
  </Icon>
);

export const TrashIcon = ({ size }: P) => (
  <Icon size={size}>
    <path d="M2.8 4.4h10.4M6.2 4.2V2.8h3.6v1.4M4.2 4.6l.6 8.6h6.4l.6-8.6" />
  </Icon>
);
