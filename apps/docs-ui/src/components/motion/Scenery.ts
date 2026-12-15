/**
 * The sprites every scene draws with, as `<defs>`: the vista (sky, two ridges, pines, ground,
 * stars and clouds), the mascot with its faces, a check, a cross and a ring of sparks. A scene
 * shows them with `<use href="#run-…">`.
 *
 * The colours are variables (`--sky`, `--far`…), set by the scene that uses them, so one sprite
 * draws the night and the day.
 */
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { Mark } from "#components/Mark";

/** A ridge of the vista, in 6 px steps: `layer` 0 is the far one. */
const ridge = (layer: number) => {
  let path = "M0 288";
  let previous = 288;
  for (let left = 0; left < 680; left += 6) {
    const height =
      203 +
      32 * layer +
      19 * Math.sin(left / 47 + layer) +
      7 * Math.cos(left / 16) +
      16 * Math.cos(left / 92) -
      39 * Math.pow(Math.abs(left - 340) / 340, 3);
    const top = 6 * Math.floor(height / 6);
    if (top !== previous) path += `H${left}V${top}`;
    previous = top;
  }
  return `${path}H680V288Z`;
};

const sparkColours = ["var(--gold)", "var(--white)", "var(--mint)", "var(--rose)"];

const Vistas = <M>(h: Html.H<M>) =>
  h.g.attrs({ id: "run-vista", "shape-rendering": "crispEdges", stroke: "none" }).children(
    h.rect.attrs({ width: "680", height: "288", fill: "var(--sky)" }),
    h.path.attrs({ d: ridge(0), fill: "var(--far)" }),
    h.path.attrs({ d: ridge(1), fill: "var(--near)" }),
    Array.from({ length: 21 }, (_, index) =>
      h.use.attrs({
        href: "#run-pine",
        fill: index % 3 ? "var(--pine)" : "var(--ground)",
        transform: `translate(${index < 11 ? index * 14 : 680 - (20 - index) * 14} 278) scale(${(24 + ((index * 29) % 40)) / 60})`,
      }),
    ),
    h.path.attrs({
      fill: "var(--ground)",
      d: "M0 250h58v6h39v6h98v-4h100v6h260v-8h68v-9h57v41H0Z",
    }),
    Array.from({ length: 27 }, (_, index) =>
      h.path.attrs({
        transform: `translate(${(index * 101 + 33) % 668} ${12 + ((index * 29) % 120)})`,
        fill: "var(--star)",
        d: index % 5 ? "M0 0h3v3h-3Z" : "M0-6h3v5h5v3H3v5H0V2h-5v-3h5Z",
      }),
    ),
    h.use.attrs({ href: "#run-cloud", x: "44", y: "42", fill: "var(--cloud)" }),
    h.use.attrs({ href: "#run-cloud", x: "396", y: "25", fill: "var(--cloud)" }),
  );

/** The mascot, with the faces a scene turns on: `--blink`, `--happy`, `--oh`. */
const Peak = <M>(h: Html.H<M>) =>
  h.g
    .attrs({
      id: "run-peak",
      transform: "translate(-12 -12)",
      stroke: "none",
      "shape-rendering": "crispEdges",
    })
    .children(
      Mark(h, { size: 24 }),
      h.path.attrs({
        opacity: "var(--blink, 0)",
        d: "M6 11h2v2H6zM14 11h2v2h-2z",
        fill: "#beb1ff",
      }),
      h.g.attr("opacity", "var(--happy, 0)").children(
        h.path.attrs({ d: "M5 11h4v3H5zM13 11h4v3h-4z", fill: "#beb1ff" }),
        h.path.attrs({
          d: "M6 11h2v1H6zM5 12h1v1H5zM8 12h1v1H8zM14 11h2v1h-2zM13 12h1v1h-1zM16 12h1v1h-1z",
          fill: "#211932",
        }),
      ),
      h.path.attrs({ opacity: "var(--oh, 0)", d: "M9 14h1v1H9zM12 14h1v1h-1z", fill: "#beb1ff" }),
    );

const Sparks = <M>(h: Html.H<M>) =>
  h.g.attrs({ id: "run-sparks", "stroke-width": "1.6" }).children(
    Array.from({ length: 12 }, (_, index) =>
      h.path.attrs({
        transform: `rotate(${index * 30}) translate(0 ${index % 2 ? 72 : 54}) rotate(${index * 17})`,
        d: "M-2-8H2V-2H8V2H2V8H-2V2H-8V-2H-2Z",
        fill: sparkColours[index % 4] ?? "",
      }),
    ),
  );

export const Scenery = <M>(h: Html.H<M>) =>
  h.svg
    .attrs({ width: "0", height: "0", "aria-hidden": "true", style: "position:absolute" })
    .children(
      h.defs(
        h.path.attrs({
          id: "run-pine",
          d: "M-3 0v-12h-14v-5h5v-6h5v-6h-6v-5h5v-6h4v-8h-3v-4h4v-8h6v8h4v4H4v8h4v6h5v5H7v6h5v6h5v5H3V0Z",
        }),
        h.path.attrs({ id: "run-cloud", d: "M0 16h10V9h12V1h23v8h10v4h14v7H0Z" }),
        Vistas(h),
        Peak(h),
        h.path.attrs({ id: "run-check", d: "M-8 0l6 6 11-13", fill: "none", "stroke-width": "4" }),
        h.path.attrs({
          id: "run-cross",
          d: "M-6-6 6 6M-6 6 6-6",
          fill: "none",
          "stroke-width": "4",
        }),
        Sparks(h),
      ),
    );

/** The vista, stretched over the whole stage, behind everything. */
export const Vista = <M>(h: Html.H<M>, over: View.Children<M, never> = []) =>
  h.svg
    .class("vista")
    .attrs({ viewBox: "0 0 680 288", preserveAspectRatio: "none" })
    .children(h.use.attr("href", "#run-vista"), over);
