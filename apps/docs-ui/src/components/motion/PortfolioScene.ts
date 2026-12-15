/**
 * The portfolio read as a scene: the reads queued on the left, packed into one envelope, run by
 * the node on the right, and unpacked in order. The runtime is `motion/portfolio-scene.ts`.
 *
 * Styles: `styles/motion/portfolio.css`.
 */
import type { Html } from "effect/ui/html";

import { initialSize } from "#motion/portfolio";
import { Scenery, Vista } from "./Scenery.ts";

const colours = ["#84e7ca", "#b5a2ff", "#ffa9bc", "#ffd76e"] as const;
const rows = ["blockNumber", "balanceOf #1", "balanceOf #2", `+${initialSize - 2} more`];
const OUTLINE = "#201939";

/** A row's height on the 288 px board, as a percentage. */
const rowTop = (index: number) => `top:${((84 + index * 46) / 288) * 100}%`;

const Node = <M>(h: Html.H<M>) =>
  h.svg
    .class("actor", "node")
    .attrs({ viewBox: "-54 -54 108 108", fill: "#b5a2ff", stroke: OUTLINE })
    .children(
      h.path.attrs({ d: "M-51-51h102V51H-51Z", fill: "#53489d", "stroke-width": "4" }),
      [0, 1, 2].map((index) =>
        h.g.attr("transform", `translate(0 ${index * 32 - 45})`).children(
          h.rect.attrs({ x: "-45", width: "90", height: "26", "stroke-width": "2" }),
          h.rect.attrs({
            x: "-37",
            y: "8",
            width: "10",
            height: "10",
            fill: "#fffdf9",
            stroke: "none",
          }),
          h.path.attrs({ d: "M-15 13h49", "stroke-width": "5", "stroke-dasharray": "5 4" }),
        ),
      ),
    );

const Envelope = <M>(h: Html.H<M>) =>
  h.div
    .class("actor", "envelope")
    .attr("hidden", "")
    .children(
      h.svg.attrs({ viewBox: "0 0 170 87", stroke: OUTLINE, "stroke-width": "2.5" }).children(
        h.rect.attrs({ x: "2", y: "9", width: "166", height: "76", rx: "8", fill: OUTLINE }),
        h.rect.attrs({
          x: "2",
          y: "4",
          width: "166",
          height: "76",
          rx: "8",
          fill: "var(--wrap)",
        }),
        h.path.attrs({ fill: "var(--flap)", "stroke-linejoin": "round", d: "M4 6L85 62 166 6Z" }),
      ),
      h.div.class("stamp").children(h.span, h.small),
    );

export const PortfolioScene = <M>(h: Html.H<M>) =>
  h.div
    .class("portfolio-scene")
    .attr("aria-hidden", "true")
    .children(
      Scenery(h),
      Vista(h, [
        h.path.attrs({
          d: "M120 177H580",
          fill: "none",
          stroke: "#887aca",
          "stroke-width": "2",
          "stroke-dasharray": "5 7",
        }),
      ]),
      h.div.class("sign", "actor", "headline").children(`${initialSize + 1} calls in memory`),
      h.div.class("sign", "actor", "node-label").children("Node · latest"),
      Node(h),
      h.div
        .class("actor", "sign", "execution")
        .attr("hidden", "")
        .children(h.div("getBlockNumber()"), h.div(h.span(`${initialSize}`), " × balanceOf()")),
      rows.map((_, index) => h.div.class("actor", "slot").attr("style", rowTop(index))),
      rows.map((label, index) =>
        h.div
          .class("actor", "sign", "entry")
          .attr("style", `--color:${colours[index]};${rowTop(index)}`)
          .children(h.span(label)),
      ),
      Envelope(h),
      h.svg
        .class("actor", "peak")
        .attr("viewBox", "-12 -12 24 24")
        .children(h.use.attr("href", "#run-peak")),
      h.svg
        .class("actor", "burst")
        .attrs({ viewBox: "-120 -90 240 180", "data-hidden": "" })
        .children(
          Array.from({ length: 12 }, (_, index) =>
            h.path.attrs({
              fill: colours[index % 4],
              stroke: OUTLINE,
              d: "M-2-7h4v5h5v4H2v5h-4V2h-5v-4h5Z",
            }),
          ),
        ),
    );
