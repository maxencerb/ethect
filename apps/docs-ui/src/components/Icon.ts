/**
 * The site's icons: one stroked path each, on a 24 by 24 grid, in the current text colour.
 *
 *     Icon(h, "search")         20 px
 *     Icon(h, "arrow", 16)
 */
import type { Html } from "effect/ui/html";

const paths = {
  arrow: "M3 12h18m-7-7 7 7-7 7",
  check: "m5 12.5 4.5 4.5L19 7.5",
  chevron: "M6 9L12 15L18 9",
  close: "M5 5l14 14M19 5 5 19",
  code: "M7 6l-6 6 6 6M17 6l6 6-6 6M14 3l-4 18",
  copy: "M9 9h12v12H9zM5 15H3V3h12v2",
  expand: "M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5",
  external: "M9 5H4V20H19V15M13 3H21V11M21 3L10 14",
  guide: "M2 5Q7 2 12 5Q17 2 22 5V20Q17 17 12 20Q7 17 2 20ZM12 5V20",
  layers: "M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
  menu: "M3 6h18M3 12h18M3 18h18",
  moon: "M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z",
  next: "M19 5v14M5 5l10 7-10 7z",
  pause: "M8 5v14M16 5v14",
  pulse: "M2 12h5l3-8 4 16 3-8h5",
  play: "M4 4v16l16-8Z",
  prev: "M5 5v14M19 5 9 12l10 7z",
  reference: "M8 3H4V21H8M16 3H20V21H16M8 12H16M12 8V16",
  retry: "M3 10a9 9 0 1 1 2 8M3 4v6h6",
  search: "M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0M16 16l6 6",
  shield: "M12 2l9 4v6q0 6-9 10-9-4-9-10V6zM8 12l3 3 5-6",
  star: "M12 1v22M1 12h22",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5M18.5 18.5L20 20M4 20l1.5-1.5M18.5 5.5L20 4",
  system: "M2 4H22V17H2ZM12 17V21M8 21H16",
} as const;

export type IconName = keyof typeof paths;

export const Icon = <M>(h: Html.H<M>, name: IconName, size = 20) =>
  h.svg
    .attrs({
      width: `${size}`,
      height: `${size}`,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.8",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(h.path.attr("d", paths[name]));
