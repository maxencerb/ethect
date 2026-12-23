/**
 * Values moving between devices: the app on the left, the devices a path talks to on the
 * right, a bench in the middle where a tool packs, signs, tests or stores what comes in, and a
 * memory panel at the bottom with the fields each move writes. Drawn as the first path starts;
 * the runtime (`motion/demo-scene.ts`) moves it.
 *
 * Styles: `styles/motion/demo.css`.
 */
import type { Html } from "effect/ui/html";

import { type Demo, destinations, devices } from "#motion/demo";
import { Device } from "./Device.ts";

const unique = <A>(items: ReadonlyArray<A>) => [...new Set(items)];

const peersOf = (demo: Demo) => unique(demo.moves.flatMap(([action]) => destinations(action)));

/** The tool on the bench: a chip, a verdict, a disk, a key or a meter, by the action. */
const Tool = <M>(h: Html.H<M>) =>
  h.div.class("tool").children(
    h.svg.attr("viewBox", "0 0 40 36").children(
      h.g.class("chip").children(
        h.path.attrs({
          d: "M8 3h24v30H8Z",
          stroke: "var(--edge)",
          "stroke-width": "2",
          fill: "#bba9fa",
        }),
        [8, 16, 24].map((y) =>
          h.path.attrs({
            d: `M3 ${y}h5v4H3Zm29 0h5v4h-5Z`,
            fill: "#ffda80",
            stroke: "var(--edge)",
          }),
        ),
        h.path.attrs({ d: "M12 8h16v20H12Z", fill: "var(--edge)" }),
        h.path.attrs({ d: "M15 12h10v3H15Zm0 5h6v3h-6Zm0 5h9v3h-9Z", fill: "var(--mint)" }),
      ),
      h.g
        .class("verdict")
        .attrs({ transform: "translate(20 18)", stroke: "var(--edge)" })
        .children(
          h.path.attrs({
            d: "M-10-14h20v4h4v20h-4v4h-20v-4h-4v-20h4Z",
            fill: "var(--result)",
            "stroke-width": "2",
          }),
          h.use.class("pass").attr("href", "#run-check"),
          h.use.class("fail").attr("href", "#run-cross"),
        ),
      h.g
        .class("disk")
        .attrs({ stroke: "var(--edge)", "stroke-width": "2" })
        .children(
          h.path.attrs({ d: "M4 3h26l6 6v24H4Z", fill: "#bba9fa" }),
          h.path.attrs({ d: "M11 3h16v10H11Zm-1 16h20v14H10Z", fill: "#fffdf9" }),
          h.path.attr("d", "M22 5v6M13 24h14m-14 4h9"),
        ),
    ),
    h.div.class("key").children(Device(h, "Signer")),
    h.div.class("meter"),
  );

/** A wire to a device, with the dot and the packet that travel it. */
const Lane = <M>(h: Html.H<M>) =>
  h.div
    .class("lane")
    .attr("hidden", "")
    .children(
      h.svg
        .class("wire")
        .attrs({ viewBox: "0 0 100 100", preserveAspectRatio: "none" })
        .children(
          h.path.attrs({
            stroke: "#9782cb",
            "stroke-width": "2",
            "vector-effect": "non-scaling-stroke",
            "stroke-dasharray": "4 4",
            fill: "none",
          }),
        ),
      h.div.class("dot"),
      h.div.class("packet"),
    );

export const DemoScene = <M>(h: Html.H<M>, demos: ReadonlyArray<Demo>) => {
  const [first] = demos;
  if (first === undefined) return false;
  const peers = unique(demos.flatMap(peersOf));
  const active = peersOf(first);
  const fields = unique(first.moves.map(([, , field]) => field));
  const inputs = [first.moves[0]?.[1] ?? []].flat();
  return h.div
    .class("demo")
    .attrs({
      "data-demo": JSON.stringify(demos),
      "data-local": active.length === 0 ? "" : undefined,
      "data-pair": active.length === 2 ? "" : undefined,
    })
    .children(
      h.div.class("api").children(first.api),
      h.div.class("device", "app").children(Device(h, "Program"), h.span("App")),
      peers.map((name) =>
        h.div
          .class("device", "peer")
          .attrs({
            "data-peer": name,
            hidden: active.includes(name) ? undefined : "",
            style: active.length === 2 ? `top:${active.indexOf(name) ? 58 : 29}%` : "",
          })
          .children(Device(h, devices[name]), h.span(name)),
      ),
      h.div.class("bench").children(
        h.div.class("line"),
        [0, 1, 2, 3].map((index) =>
          h.div
            .class("tile")
            .attrs({
              hidden: index >= inputs.length ? "" : undefined,
              style: `top:${50 + 13 * (index - (inputs.length - 1) / 2)}%`,
            })
            .children(inputs[index] ?? ""),
        ),
        Tool(h),
        h.div.class("result").attr("hidden", ""),
      ),
      Lane(h),
      Lane(h),
      h.svg
        .class("mascot")
        .attr("viewBox", "-12 -12 24 24")
        .children(h.use.attr("href", "#run-peak")),
      h.svg
        .class("spark")
        .attrs({ viewBox: "-90 -90 180 180", stroke: "var(--edge)" })
        .children(h.use.attr("href", "#run-sparks")),
      h.div
        .class("memory")
        .children(
          [0, 1, 2].map((index) =>
            h.div
              .attr("hidden", fields[index] === undefined ? "" : undefined)
              .children(h.small(fields[index] ?? ""), h.span("—")),
          ),
        ),
    );
};
