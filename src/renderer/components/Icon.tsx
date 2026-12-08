/**
 * Egne inline SVG-ikoner (24×24, stroke-baserede). Ingen eksterne ikonbiblioteker.
 */
import type { SVGProps } from 'react';

const PATHS = {
  logo: 'M6 3h8l4 4v14H6z M14 3v4h4 M9 13h6 M9 17h4',
  file: 'M6 3h8l4 4v14H6z M14 3v4h4',
  folderOpen: 'M3 7h6l2 2h10v10H3z M3 11h18',
  save: 'M5 3h11l3 3v15H5z M8 3v5h8V3 M8 21v-7h8v7',
  saveAs: 'M5 3h11l3 3v7 M5 3v18h7 M8 3v5h8V3 M16 17h6 M19 14v6',
  close: 'M6 6l12 12 M18 6L6 18',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14 M16 16l5 5',
  sun: 'M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8 M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z',
  pages: 'M4 4h7v9H4z M13 4h7v9h-7z M4 15h7v5H4z M13 15h7v5h-7z',
  edit: 'M4 20h4L19 9l-4-4L4 16z M14 6l4 4',
  comment: 'M4 5h16v11H9l-5 4z',
  signature: 'M3 17c3-6 5-6 6-3s2 3 4-1 3-3 4 0 2 2 4 0 M3 21h18',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9c-4.5-1-8-4-8-9V6z M9 12l2 2l4-4',
  ruler: 'M3 17L17 3l4 4L7 21z M7 13l2 2 M10 10l2 2 M13 7l2 2',
  sparkles: 'M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8z M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z',
  cursor: 'M5 3l14 7l-6 2l-2 6z',
  text: 'M5 5h14 M12 5v14 M9 19h6',
  highlight: 'M4 20h8 M14 4l6 6l-8 8H6v-6z',
  pen: 'M3 21l3.5-1L20 6.5L17.5 4L4 17.5z M15 6.5l2.5 2.5',
  image: 'M3 5h18v14H3z M3 16l5-5l4 4l3-3l6 6 M15.5 8.5a1.5 1.5 0 1 0 0.01 0',
  redact: 'M4 6h16v4H4z M4 14h10v4H4z',
  formText: 'M3 7h18v10H3z M7 10v4 M6 10h2 M6 14h2',
  checkbox: 'M4 4h16v16H4z M8 12l3 3l5-6',
  undo: 'M9 14L4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5l-5-5 M20 9H10a6 6 0 0 0 0 12h3',
  zoomIn: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14 M16 16l5 5 M8 11h6 M11 8v6',
  zoomOut: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14 M16 16l5 5 M8 11h6',
  chevronLeft: 'M15 5l-7 7l7 7',
  chevronRight: 'M9 5l7 7l-7 7',
  chevronDown: 'M5 9l7 7l7-7',
  rotate: 'M20 11a8 8 0 1 0-2.3 5.7 M20 4v7h-7',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13',
  merge: 'M6 3v6a6 6 0 0 0 6 6v6 M18 3v6a6 6 0 0 1-6 6',
  compress: 'M9 3v6H3 M15 3v6h6 M9 21v-6H3 M15 21v-6h6',
  lock: 'M6 11h12v10H6z M8 11V7a4 4 0 0 1 8 0v4',
  scan: 'M3 8V3h5 M16 3h5v5 M21 16v5h-5 M8 21H3v-5 M7 12h10',
  upload: 'M12 16V4 M7 9l5-5l5 5 M4 15v5h16v-5',
  monitor: 'M3 4h18v12H3z M8 20h8 M12 16v4',
  globe: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18 M3 12h18 M12 3c3 3 3 15 0 18 M12 3c-3 3-3 15 0 18',
  info: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18 M12 11v6 M12 7.5v.5',
  check: 'M5 12l5 5l9-10',
  alert: 'M12 3l10 18H2z M12 10v5 M12 18v.5',
  panel: 'M3 4h18v16H3z M9 4v16',
  command: 'M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z',
} as const;

export type IconName = keyof typeof PATHS;

interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName;
  size?: number;
}

export function Icon({ name, size = 18, className, ...rest }: IconProps): React.JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      {...rest}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
