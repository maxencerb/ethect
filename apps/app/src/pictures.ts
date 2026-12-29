import type { Html } from "effect/ui/html";
import landscape from "./landscape.svg";

const icons = {
  arrow: "M3 12h18m-7-7 7 7-7 7",
  check: "M4 13l5 5L20 6",
  code: "M7 6l-6 6 6 6M17 6l6 6-6 6M14 3l-4 18",
  copy: "M9 9h12v12H9zM5 15H3V3h12v2",
  down: "M6 9l6 6 6-6",
  external: "M9 5H4V20H19V15M13 3H21V11M21 3L10 14",
  key: "M13 11a5 5 0 1 0-3 3l2 2h3v3h3v3h4v-4z",
  moon: "M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z",
  phone: "M7 2H17V22H7ZM11 18H13",
  plus: "M12 5v14M5 12h14",
  retry: "M3 10a9 9 0 1 1 2 8M3 4v6h6",
  round: "M4 21A17 17 0 0 1 21 4",
  sharp: "M4 21V4h17",
  shield: "M12 2l9 4v6q0 6-9 10-9-4-9-10V6zM8 12l3 3 5-6",
  soft: "M4 21v-9a8 8 0 0 1 8-8h9",
  spark: "M12 1v22M1 12h22",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5M18.5 18.5L20 20M4 20l1.5-1.5M18.5 5.5L20 4",
  system: "M2 4H22V17H2ZM12 17V21M8 21H16",
};

/** View: one of the icons of ethect.dev. */
export const Icon = <M>(h: Html.H<M>, name: keyof typeof icons, size = 20) =>
  h.svg
    .class("icon")
    .attrs({ width: `${size}`, height: `${size}`, viewBox: "0 0 24 24", "aria-hidden": "true" })
    .children(h.path.attr("d", icons[name]));

const Filled = <M>(h: Html.H<M>, fill: string, d: string) => h.path.attrs({ fill, d });

/** View: Peak, the little mountain of ethect. `scene.css` moves it, and its face. */
export const Mark = <M>(h: Html.H<M>, size: number) =>
  h.svg
    .class("mark")
    .attrs({
      width: `${size}`,
      height: `${size}`,
      viewBox: "0 0 24 24",
      "shape-rendering": "crispEdges",
      "aria-hidden": "true",
    })
    .children(
      Filled(
        h,
        "#211932",
        "M10 1h4v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v4h-1v1h-1v1h-2v1h-1v1h-1v1h-1v3h2v1h-3v-3h-1v1h-2v1h-2v-1H9v-1H8v3H5v-1h2v-3H6v-1H5v-1H4v-1H2v-1H1v-1H0v-4h1v-1h1V9h1V8h1V7h1V6h1V5h1V4h1V3h1V2h1Z",
      ),
      Filled(
        h,
        "#beb1ff",
        "M10 2h4v1h1v1h1v1h1v1h1v1h1v1h1v1H4V8h1V7h1V6h1V5h1V4h1V3h1ZM2 10h20v1h1v4h-1v1H2v-1H1v-4h1Zm3 7h14v1h-1v1h-1v1h-2v1h-2v1h-2v-1H9v-1H7v-1H6v-1H5Z",
      ),
      Filled(h, "#faf5ff", "M10 2h2v3h-2v1H8v1H6V6h1V5h1V4h1V3h1ZM2 10h1v2H2v1H1v-2h1Z"),
      Filled(
        h,
        "#9374ff",
        "M14 3h1v1h1v1h1v1h1v1h1v1h1v1H8V8h2V7h2V6h2Zm0 7h8v1h1v4h-1v1H2v-1h12Zm-4 7h9v1h-1v1h-1v1h-2v1h-2v1h-2v-1H9v-1H7v-1h1v-1h2Z",
      ),
      Filled(
        h,
        "#6840dc",
        "M18 7h1v1h1v1h-3V8h1Zm3 3h1v1h1v4h-1v1h-4v-1h2v-2h1Zm-5 7h3v1h-1v1h-1v1h-2v1h-2v1h-2v-1h-1v-1h2v-1h2v-1h2Z",
      ),
      h.g
        .class("face")
        .children(
          Filled(h, "#ff92aa", "M2 14h2v1H2zm15 0h2v1h-2z"),
          Filled(h, "#211932", "M9 14h4v1H9Z"),
          h.rect.attrs({ fill: "#211932", x: "6", y: "11", width: "2", height: "3" }),
          h.rect.attrs({ fill: "#211932", x: "14", y: "11", width: "2", height: "3" }),
        ),
    );

const some = (count: number, name: string) =>
  Array.from({ length: count }, (_, i) => `${name}-${i + 1}`);

/** What is in `landscape.svg`, from the back to the front. */
const layers = {
  sky: [...some(4, "stars"), "meteor", ...some(4, "cloud")],
  land: ["ridges", "lights", ...some(9, "firefly")],
};

/** View: the landscape of ethect.dev. Each part of the drawing is an element here: `scene.css` moves it. */
export const Landscape = <M>(h: Html.H<M>) =>
  h.div
    .class("landscape")
    .attr("aria-hidden", "true")
    .children(
      Object.entries(layers).map(([layer, parts]) =>
        h.svg
          .class(layer)
          .attrs({
            viewBox: "0 0 414 220",
            preserveAspectRatio: "none",
            "shape-rendering": "crispEdges",
          })
          .children(parts.map((part) => h.use.class(part).attr("href", `${landscape}#${part}`))),
      ),
    );
