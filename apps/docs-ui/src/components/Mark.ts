/**
 * The logo: a pixel creature that peeks, blinks and glances while the page is idle, and greets
 * the pointer on the wordmark. Its animations are CSS only (`styles/mark.css`), and stop while
 * a scene plays (`[data-peak-playing]`) or when the reader asks for less motion.
 */
import type { Html } from "effect/ui/html";

const body =
  "M10 1h4v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v4h-1v1h-1v1h-2v1h-1v1h-1v1h-1v3h2v1h-3v-3h-1v1h-2v1h-2v-1H9v-1H8v3H5v-1h2v-3H6v-1H5v-1H4v-1H2v-1H1v-1H0v-4h1v-1h1V9h1V8h1V7h1V6h1V5h1V4h1V3h1V2h1Z";

/** The fills, from the outline to the shade. */
const layers = [
  [
    "#beb1ff",
    "M10 2h4v1h1v1h1v1h1v1h1v1h1v1h1v1H4V8h1V7h1V6h1V5h1V4h1V3h1ZM2 10h20v1h1v4h-1v1H2v-1H1v-4h1Zm3 7h14v1h-1v1h-1v1h-2v1h-2v1h-2v-1H9v-1H7v-1H6v-1H5Z",
  ],
  ["#faf5ff", "M10 2h2v3h-2v1H8v1H6V6h1V5h1V4h1V3h1ZM2 10h1v2H2v1H1v-2h1Z"],
  [
    "#9374ff",
    "M14 3h1v1h1v1h1v1h1v1h1v1h1v1H8V8h2V7h2V6h2Zm0 7h8v1h1v4h-1v1H2v-1h12Zm-4 7h9v1h-1v1h-1v1h-2v1h-2v1h-2v-1H9v-1H7v-1h1v-1h2Z",
  ],
  [
    "#6840dc",
    "M18 7h1v1h1v1h-3V8h1Zm3 3h1v1h1v4h-1v1h-4v-1h2v-2h1Zm-5 7h3v1h-1v1h-1v1h-2v1h-2v1h-2v-1h-1v-1h2v-1h2v-1h2Z",
  ],
] as const;

export interface MarkOptions {
  readonly size?: number;
  /** Whether it plays its idle animation: the one in the header does. */
  readonly idle?: boolean;
}

export const Mark = <M>(h: Html.H<M>, { size = 32, idle = false }: MarkOptions = {}) =>
  h.svg
    .class("mark")
    .attrs({
      "data-peak-header": idle ? "" : undefined,
      width: `${size}`,
      height: `${size}`,
      viewBox: "0 0 24 24",
      "aria-hidden": "true",
      "shape-rendering": "crispEdges",
    })
    .children(
      h.path.attrs({ fill: "#211932", d: body }),
      layers.map(([fill, d]) => h.path.attrs({ fill, d })),
      h.g
        .class("face")
        .children(
          h.path.attrs({ fill: "#ff92aa", d: "M2 14h2v1H2zm15 0h2v1h-2z" }),
          h.path.attrs({ fill: "#211932", d: "M9 14h4v1H9Z" }),
          h.rect.attrs({ x: "6", y: "11", width: "2", height: "3" }),
          h.rect.attrs({ x: "14", y: "11", width: "2", height: "3" }),
        ),
    );
