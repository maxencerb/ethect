/**
 * The scene of a batch. On `reference/call/all`: three reads loaded into one crate, sent to the
 * node as one call, and unpacked in order. Elsewhere: a reader that picks, for each read, the
 * first of three ways that works (Multicall3, a state override, or one call each). The runtime
 * is `motion/batch-scene.ts`.
 *
 * Styles: `styles/motion/batch.css`.
 */
import type { Html } from "effect/ui/html";

const EDGE = "var(--edge)";
const WHITE = "#fffdf9";

const reads = [
  ["symbol()", "0x95d89b41", '"USDC"'],
  ["decimals()", "0x313ce567", "6"],
  ["balanceOf", "0x70a08231", "42191050n"],
] as const;
const colours = ["#84e7ca", "#b5a2ff", "#ffa9bc", "#ffd76e"] as const;
const tiers = ["Multicall3", "Override", "Direct"] as const;

const level = (index: number) => 31 + 20 * index;

const Rack = <M>(h: Html.H<M>) =>
  h.svg
    .class("rack")
    .attrs({ viewBox: "0 0 54 54", preserveAspectRatio: "none", "shape-rendering": "crispEdges" })
    .children(
      h.path.attrs({ fill: EDGE, d: "M3 0H51V2H54V50H51V54H43V51H11V54H3V50H0V2H3Z" }),
      [0, 1, 2].map((index) =>
        h.g
          .attrs({ transform: `translate(3 ${index * 16 + 3})`, style: `--ink:${colours[index]}` })
          .children(
            h.path.attrs({ fill: "#a695ea", d: "M0 0h48v13H0Z" }),
            h.path.attrs({ fill: "#ebe5ff", d: "M0 0h48v2H0Z" }),
            h.path.attrs({ fill: EDGE, d: "M3 3h8v8H3ZM18 5h4v4h-4Zm7 0h4v4h-4Zm7 0h12v4H32Z" }),
            h.path.class("lamp").attr("d", "M5 5h4v4H5Z"),
          ),
      ),
    );

const Crate = <M>(h: Html.H<M>) =>
  h.svg
    .class("crate")
    .attrs({
      viewBox: "0 0 46 48",
      preserveAspectRatio: "none",
      "shape-rendering": "crispEdges",
      "data-hidden": "",
    })
    .children(
      h.path.attrs({ fill: EDGE, d: "M0 4H4V0H42V4H46V44H42V48H4V44H0Z" }),
      h.path.attrs({ fill: "currentColor", d: "M3 6H6V3H40V6H43V42H40V45H6V42H3Z" }),
      h.path.attrs({ fill: WHITE, d: "M6 3H40V6H6Z" }),
      h.path.attrs({ fill: EDGE, d: "M6 9H40V40H6Z" }),
      reads.map((_, index) =>
        h.path.class("cargo").attrs({ fill: colours[index], d: `M9 ${12 + 9 * index}h28v7H9Z` }),
      ),
    );

const Parcel = <M>(h: Html.H<M>, colour: string) =>
  h.svg
    .class("parcel")
    .attrs({ viewBox: "0 0 30 20", "shape-rendering": "crispEdges", "data-hidden": "" })
    .children(
      h.path.attrs({ fill: EDGE, d: "M0 0h30v20H0Z" }),
      h.path.attrs({ fill: colour, d: "M2 2h26v16H2Z" }),
      h.path.attrs({ fill: "none", stroke: EDGE, "stroke-width": "2", d: "M2 3L15 12 28 3" }),
      h.path.attrs({ fill: WHITE, d: "M2 2h26v2H2Z" }),
    );

/** Three reads, one crate. */
const All = <M>(h: Html.H<M>) => [
  ...reads.map(([name, selector, result], index) =>
    h.div
      .class("tag", "read")
      .attrs({
        "data-name": name,
        "data-selector": selector,
        "data-result": result,
        style: `--ink:${colours[index]};top:${level(index)}%`,
      })
      .children(name),
  ),
  Rack(h),
  Crate(h),
  ...reads.map((_, index) => Parcel(h, colours[index] ?? "")),
];

/** A reader, its three gates, and a packet per read. */
const Tiers = <M>(h: Html.H<M>) => [
  h.div.class("reader").children(
    h.div.class("timer"),
    colours.map((colour, index) =>
      h.div
        .class("cell")
        .attrs({
          style: `--ink:${index === 2 ? colours[0] : colour};left:${25 + 25 * index}%`,
          hidden: index === 3 ? "" : undefined,
        })
        .children(["A", "B", "A", "D"][index] ?? ""),
    ),
    h.div.class("vents"),
  ),
  ...tiers.map((tier, index) =>
    h.div
      .class("gate")
      .attr("style", `top:${level(index)}%`)
      .children(h.b(`${index + 1}`), tier),
  ),
  ...colours.map((colour) => h.div.class("packet").attrs({ style: `--ink:${colour}`, hidden: "" })),
];

export const BatchScene = <M>(h: Html.H<M>, slug: string) => {
  const all = slug === "reference/call/all";
  return h.div
    .class("batch")
    .attrs({ "data-batch-scene": all ? "all" : "tiers", "aria-hidden": "true" })
    .children(
      h.svg
        .class("wires")
        .attrs({ viewBox: "0 0 100 100", preserveAspectRatio: "none", fill: "none" })
        .children(
          tiers.map((_, index) =>
            h.path.attrs({
              d: all ? `M28 ${level(index)}H81` : `M30 51H39L55 ${level(index)}H72`,
              "vector-effect": "non-scaling-stroke",
            }),
          ),
        ),
      h.div.class("tag", "left").children(all ? "Program" : "Reader"),
      h.div.class("tag", "right").children("Node"),
      all ? All(h) : Tiers(h),
      h.svg
        .class("mascot")
        .attr("viewBox", "-12 -12 24 24")
        .children(h.use.attr("href", "#run-peak")),
      h.svg
        .class("sparks")
        .attrs({ viewBox: "-84 -84 168 168", stroke: EDGE, "data-hidden": "" })
        .children(h.use.attr("href", "#run-sparks")),
      h.div.class("tag", "caption").children(all ? "3 reads · 0 RPC" : "balanceOf · A + B + A"),
    );
};
