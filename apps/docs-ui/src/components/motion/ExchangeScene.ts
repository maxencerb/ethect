/**
 * Two endpoints and the link between them: a parcel goes over it, is signed, or is pushed back
 * unasked, and a panel at the bottom keeps the values each move changed. One story per path;
 * the runtime (`motion/exchange-scene.ts`) plays the one picked.
 *
 * Styles: `styles/motion/exchange.css`.
 */
import type { Html } from "effect/ui/html";

import type { Exchange } from "#motion/trace";
import { Device } from "./Device.ts";

export const ExchangeScene = <M>(h: Html.H<M>, stories: ReadonlyArray<Exchange | undefined>) => {
  const first = stories.find((story) => story !== undefined);
  if (first === undefined) return false;
  const peer = first.peer ?? "Node";
  const [, action, label, value] = first.moves[0] ?? [0, "local", "", ""];
  const encodes = stories.some((story) => story?.moves.some(([, action]) => action === "encode"));
  return h.div
    .class("exchange")
    .attrs({
      "data-exchange": JSON.stringify(stories),
      "data-action": action,
      hidden: stories[0] === undefined ? "" : undefined,
    })
    .children(
      h.div.class("link").children(h.i, h.i, h.i),
      h.div
        .class("endpoint", "client")
        .children(h.div(Device(h, "Program")), h.span(peer === "Wallet" ? "App" : "Program")),
      h.div
        .class("endpoint", "peer", peer === "Wallet" && "wallet")
        .children(h.div(Device(h, peer)), h.span(peer)),
      encodes && Array.from({ length: 4 }, () => h.div.class("byte").attr("hidden", "")),
      h.div.class("cargo").children(
        h.div.class("tag").children(label),
        h.div.class("data").children(value),
        h.svg
          .class("seal")
          .attr("viewBox", "0 0 24 24")
          .children(
            h.path.attrs({
              d: "M12 1h9v2h2v10h-2v2h-9v-2L5 20v3H1v-6L10 8V3h2Z",
              fill: "var(--gold)",
              stroke: "var(--edge)",
              "stroke-width": "2",
            }),
            h.path.attrs({ d: "M15 5h4v4h-4Z", fill: "var(--edge)" }),
          ),
      ),
      h.svg
        .class("courier")
        .attr("viewBox", "-12 -12 24 24")
        .children(h.use.attr("href", "#run-peak")),
      h.svg
        .class("burst")
        .attrs({ viewBox: "-90 -90 180 180", stroke: "var(--edge)" })
        .children(h.use.attr("href", "#run-sparks")),
      h.div
        .class("output")
        .children(
          first.slots.map(([name, update]) =>
            h.div(h.small(name), h.span(update?.[0] === 0 ? update[1] : "—")),
          ),
        ),
    );
};
