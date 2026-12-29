import type { Html } from "effect/ui/html";

/** The icons: one path each, in a square of 24, drawn as a line. */
const paths = {
  back: "M20 12H4m7-7-7 7 7 7",
  check: "m4 12 5 5L20 6",
  close: "M6 6l12 12M6 18 18 6",
  copy: "M10 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Zm5-4v-.2A1.8 1.8 0 0 0 13.2 2H5a3 3 0 0 0-3 3v8.2A1.8 1.8 0 0 0 3.8 15H4",
  down: "m6 9 6 6 6-6",
  external: "M6 18 18 6M7 6h11v11",
  forward: "M4 12h16m-7-7 7 7-7 7",
  grid: "M4.6 3.5h4.2q1.2 0 1.2 1.2v4.1q0 1.2-1.2 1.2H4.6q-1.1 0-1.1-1.2V4.7q0-1.2 1.1-1.2Zm10.6 0h4.1q1.2 0 1.2 1.2v4.1q0 1.2-1.2 1.2h-4.1Q14 10 14 8.8V4.7q0-1.2 1.2-1.2ZM4.6 14h4.2q1.2 0 1.2 1.2v4.1q0 1.2-1.2 1.2H4.6q-1.1 0-1.1-1.2v-4.1Q3.5 14 4.6 14Zm10.6 0h4.1q1.2 0 1.2 1.2v4.1q0 1.2-1.2 1.2h-4.1Q14 20.5 14 19.3v-4.1q0-1.2 1.2-1.2Z",
  key: "M14.4 15.1a6 6 0 1 0-5.5-5.5L2.5 16v5.5H8V18h3v-3h3.4ZM16.7 7.3h.1",
  leave: "M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5m-1-9h12m-5-5 5 5-5 5",
  mobile:
    "M7.5 2h9A2.5 2.5 0 0 1 19 4.5v15a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 19.5v-15A2.5 2.5 0 0 1 7.5 2ZM11 18.5h2",
  network: "M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0Zm8-8c4.5 4 4.5 12 0 16-4.5-4-4.5-12 0-16ZM4 12h16",
  next: "m9 6 6 6-6 6",
  qr: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4m-7 0v4h3m4 0h.01M21 14h.01",
  search: "M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2.1 4.9 5.3 5.3",
  swap: "M3 8h18l-4-4M21 16H3l4 4",
  wallet:
    "M20 8H5a2 2 0 0 1 0-4h13v4M3 6v12a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1Zm1 4h-5a2 2 0 0 0 0 4h5",
  warning:
    "M12 8.5v4m0 3h.01M10.5 4a1.75 1.75 0 0 1 3 0L22 18a1.6 1.6 0 0 1-1.5 2.5h-17A1.6 1.6 0 0 1 2 18Z",
};
export type IconName = keyof typeof paths;

/** View: an icon, in the colour of the text around it. That text says what it means. */
export const Icon = <M>(h: Html.H<M>, name: IconName) =>
  h.svg
    .class("ethect-icon")
    .attrs({ "data-icon": name, viewBox: "0 0 24 24", "aria-hidden": "true" })
    .children(h.path.attr("d", paths[name]));

/**
 * The same icon as the address of a picture, for the place of one that is missing. A picture does not
 * know the colours of the page: its grey is read on light and on dark.
 */
export const pictureOf = (name: IconName): string =>
  addressOf(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 -10 44 44" fill="none" stroke="#8584a0" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`,
  );

/** An SVG as the address of a picture. */
export const addressOf = (svg: string): string => `data:image/svg+xml,${encodeURIComponent(svg)}`;
