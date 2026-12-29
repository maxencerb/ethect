import type { Html } from "effect/ui/html";

/** The sky, from the clouds that are the furthest to the ground, then its stars. */
const sky = [
  {
    opacity: ".095",
    d: "M0 22h7v-4h11v4h4v4h4v9h7v-4h12v4h5v4h6v6h7v-3h9v3h4v5h9v3h30v-6h8v-4h7v-6h5v-3h10v3h4v4h6V30h5v-4h8v-4h4V18h5v-4h10v4h5v5h8v33H0Z",
  },
  {
    opacity: ".14",
    d: "M0 33h11v3h5v4h4v4h10v-4h11v4h5v3h4v3h18v6h73v-7h9v-4h5v-5h10v4h9v-6h5v-4h4v-3h10v4h7v21H0Z",
  },
  {
    fill: "var(--_surface)",
    d: "M0 42h7v3h5v4h10v-3h9v3h4v3h12v-2h10v3h16v1h54v-2h14v-3h8v-3h10v4h13v-3h9v-5h5v-4h9v3h5v15H0Z",
  },
  {
    opacity: ".5",
    d: "M38 14h1.5v2H42v1.5h-2.5V20H38v-2.5h-2V16h2zm108-4h1.5v2h2V13h-2V15H146v-2h-2v-1h2zm-83 20h2v2h-2zm67-4h2v2h-2zm-71-17h1.5v1.5h-1.5z",
  },
];

/** The mountain, one colour after the other. */
const peak = [
  "#211932 M10 1h4v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v4h-1v1h-1v1h-2v1h-1v1h-1v1h-1v3h2v1h-3v-3h-1v1h-2v1h-2v-1H9v-1H8v3H5v-1h2v-3H6v-1H5v-1H4v-1H2v-1H1v-1H0v-4h1v-1h1V9h1V8h1V7h1V6h1V5h1V4h1V3h1V2h1Z",
  "#beb1ff M10 2h4v1h1v1h1v1h1v1h1v1h1v1h1v1H4V8h1V7h1V6h1V5h1V4h1V3h1ZM2 10h20v1h1v4h-1v1H2v-1H1v-4h1Zm3 7h14v1h-1v1h-1v1h-2v1h-2v1h-2v-1H9v-1H7v-1H6v-1H5Z",
  "#faf5ff M10 2h2v3h-2v1H8v1H6V6h1V5h1V4h1V3h1ZM2 10h1v2H2v1H1v-2h1Z",
  "#9374ff M14 3h1v1h1v1h1v1h1v1h1v1h1v1H8V8h2V7h2V6h2Zm0 7h8v1h1v4h-1v1H2v-1h12Zm-4 7h9v1h-1v1h-1v1h-2v1h-2v1h-2v-1H9v-1H7v-1h1v-1h2Z",
  "#6840dc M18 7h1v1h1v1h-3V8h1Zm3 3h1v1h1v4h-1v1h-4v-1h2v-2h1Zm-5 7h3v1h-1v1h-1v1h-2v1h-2v1h-2v-1h-1v-1h2v-1h2v-1h2Z",
  "#ff92aa M2 14h2v1H2zm15 0h2v1h-2z",
  "#211932 M9 14h4v1H9Z",
].map((drawn) => drawn.split(/ (.*)/) as [colour: string, path: string]);

const Eye = <M>(h: Html.H<M>, x: string) =>
  h.rect
    .class("ethect-eye")
    .attrs({ fill: "#211932", x, y: "11", width: "2", height: "3" })
    .children();

/** View: the little mountain in its landscape, which a site may leave out. It says nothing. */
export const Art = <M>(h: Html.H<M>) =>
  h.div
    .class("ethect-art")
    .attr("aria-hidden", "true")
    .children(
      h.svg
        .class("ethect-sky")
        .attrs({ viewBox: "0 0 200 56", preserveAspectRatio: "none" })
        .children(sky.map((path) => h.path.attrs(path))),
      h.span.class("ethect-spark").children(),
      h.svg
        .class("ethect-peak")
        .attr("viewBox", "0 0 24 24")
        .children(
          peak.map(([fill, d]) => h.path.attrs({ fill, d })),
          Eye(h, "6"),
          Eye(h, "14"),
        ),
      h.span.class("ethect-spark").children(),
    );
