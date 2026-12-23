/**
 * A device of a scene, in pixels: the program, a node, a key, a wallet… The case takes the
 * colour of `--case`, which the scene sets for the device's role.
 */
import type { Html } from "effect/ui/html";

import type { Actor } from "#motion/trace";

const W = "#fffdf9";
const EDGE = "var(--edge)";

type Path = readonly [d: string, fill?: string];

/** The paths of each device, each in `--case` unless it names a fill. */
const drawings: Readonly<Record<Exclude<Actor, "Node" | "Chain">, ReadonlyArray<Path>>> = {
  Program: [
    ["M2 0h36v2h2v26h-2v2H26v2h6v4H8v-4h6v-2H2v-2H0V2h2Z", EDGE],
    ["M2 2h36v24H2Zm14 28h8v2h-8Z"],
    ["M2 2h36v2H4v20H2Z", W],
    ["M5 5h30v18H5Z", EDGE],
    ["M9 9h3v2h2v2h2v2h-2v2h-2v2H9v-2h2v-2h2v-2h-2v-2H9Zm10 8h10v2H19Z", "#84e7ca"],
  ],
  Signer: [
    [
      "M20 0h14v3h4v4h2v11h-4v3h-4v2h-9v-2h-3v5h-5v5h-5v5H0V26h3v-3h3v-3h3v-3h3v-3h3V6h2V3h3Z",
      EDGE,
    ],
    ["M22 2h10v3h4v4h2v7h-4v3h-4v2h-5v-2h-7v5h-5v5H8v5H2v-6L17 13V8h2V5h3Z"],
    ["M26 6h6v6h-6Z", EDGE],
    ["M22 2h10v2H22Z", W],
  ],
  Wallet: [
    ["M4 3h8V0h19v4h5v9h4v16h-4v7H2v-2H0V6h4Z", EDGE],
    ["M15 2h14v5H15Z", "#84e7ca"],
    ["M4 9h30v5H21v14h13v5H3V8h1Z"],
    ["M4 9h30v2H4Zm19 7h15v10H23Z", W],
    ["M26 19h4v4h-4Z", EDGE],
  ],
  Transport: [
    ["M0 8h25V1h4l11 11v3L29 26h-4v-6H0Zm0 17 10-10 5 4v3h24v10H15v4h-5Z", EDGE],
    ["M2 10h25V5l10 9-10 8v-4H2Zm35 14v6H13v4l-10-8 7-6h3v4Z"],
  ],
  Provider: [
    ["M10 0h6v9h8V0h6v9h6v8h-4v6h-4v4h-5v9h-6v-9h-5v-4H8v-6H4V9h6Z", EDGE],
    ["M6 11h28v4h-4v6h-4v4H14v-4h-4v-6H6Z"],
    ["M10 12h18v2H10Z", W],
  ],
  Service: [
    ["M0 2h40v33H0Z", EDGE],
    ["M2 4h36v6H2Zm0 8h36v21H2Z"],
    ["M4 6h3v2H4Zm6 0h3v2h-3ZM4 14h32v17H4Z", W],
    ["M7 17h17v3H7Zm0 7h24v3H7Z", EDGE],
  ],
};

const paths = <M>(h: Html.H<M>, list: ReadonlyArray<Path>) =>
  list.map(([d, fill]) => h.path.attrs({ fill, d }));

/** A rack of three servers; each light is `--light-<n>` when the scene turns it on. */
const Node = <M>(h: Html.H<M>) => [
  h.path.attrs({ fill: EDGE, d: "M1 0h38v34h-3v2h-6v-2H10v2H4v-2H1Z" }),
  ...[2, 12, 22].map((top) =>
    h.g
      .attr("transform", `translate(3 ${top})`)
      .children(
        h.path.attr("d", "M0 0h34v8H0Z"),
        h.path.attrs({ fill: W, d: "M0 0h34v1H0Z" }),
        h.path.attrs({ fill: `var(--light-${(top - 2) / 10}, ${W})`, d: "M2 2h4v4H2Z" }),
        h.path.attrs({ fill: EDGE, d: "M15 3h3v2h-3Zm5 0h3v2h-3Zm5 0h6v2h-6Z" }),
      ),
  ),
];

/** Three blocks, stacked up the steps. */
const Chain = <M>(h: Html.H<M>) =>
  [0, 1, 2].map((index) =>
    h.g
      .attr("transform", `translate(${index * 10} ${20 - index * 10})`)
      .children(
        h.path.attrs({ fill: EDGE, d: "M2 0h16v16H2Z" }),
        h.path.attr("d", "M4 2h12v12H4Z"),
        h.path.attrs({ fill: W, d: "M4 2h12v3H4Z" }),
      ),
  );

export const Device = <M>(h: Html.H<M>, actor: Actor) =>
  h.svg
    .class("device-art")
    .attrs({
      width: "100%",
      height: "100%",
      viewBox: "0 0 40 36",
      "shape-rendering": "crispEdges",
      fill: "var(--case)",
    })
    .children(
      actor === "Node" ? Node(h) : actor === "Chain" ? Chain(h) : paths(h, drawings[actor]),
    );
