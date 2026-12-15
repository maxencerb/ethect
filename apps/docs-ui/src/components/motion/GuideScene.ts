/**
 * The scene of a guide's trace. For `guides/transactions`: an amount, two calls that are
 * signed and sent along their lanes to a node, and the blocks they land in. For the events
 * guide: a chain of blocks, a note posted, and the records a reader finds in them. The runtime
 * is `motion/guide-scene.ts`.
 *
 * Styles: `styles/motion/guide.css`.
 */
import type { Html } from "effect/ui/html";

const EDGE = "var(--edge)";

const Coin = <M>(h: Html.H<M>) =>
  h.svg.attr("viewBox", "0 0 24 24").children(
    h.path.attrs({ fill: EDGE, d: "M7 0h10v2h4v4h2v12h-2v4h-4v2H7v-2H3v-4H1V6h2V2h4Z" }),
    h.path.attrs({
      fill: "var(--gold)",
      d: "M8 2h8v2h3v3h2v10h-2v3h-3v2H8v-2H5v-3H3V7h2V4h3Z",
    }),
    h.path.attrs({
      fill: "#a66327",
      d: "M11 4h2v2h4v3h-7v2h7v7h-4v2h-2v-2H7v-3h7v-2H7V6h4Z",
    }),
  );

const Envelope = <M>(h: Html.H<M>) =>
  h.svg.attr("viewBox", "0 0 48 28").children(
    h.path.attrs({ fill: "var(--ink)", stroke: EDGE, "stroke-width": "2", d: "M1 1h46v26H1Z" }),
    h.path.attrs({
      fill: "var(--white)",
      stroke: EDGE,
      "stroke-width": "2",
      d: "M1 1h46L24 19Z",
    }),
    h.path.attrs({ fill: "#9468ff", stroke: EDGE, "stroke-width": "2", d: "M19 11h10v10H19Z" }),
  );

const Lane = <M>(h: Html.H<M>, name: string, index: number) =>
  h.div
    .class("lane")
    .attr("style", `--row:${index ? 77 : 51}%;--ink:var(--${index ? "mint" : "gold"})`)
    .children(
      h.div.class("rail"),
      h.div.class("call", "ticket").children(name),
      h.div.class("socket").children("Ready"),
      h.div.class("parcel", "ticket").attr("hidden", "").children(h.span, Envelope(h)),
    );

const Transactions = <M>(h: Html.H<M>) => [
  h.div.class("rack").children(h.div.class("rack-head").children(h.i, "Node", h.i)),
  h.div.class("amount").children(Coin(h), h.span("100 USDC")),
  ...["approve", "deposit"].map((name, index) => Lane(h, name, index)),
  h.svg
    .class("key")
    .attrs({ viewBox: "0 0 32 32", "data-hidden": "" })
    .children(
      h.path.attrs({
        fill: "var(--gold)",
        stroke: EDGE,
        "stroke-width": "2",
        d: "M16 2h12v3h2v11h-3v2h-9l-3 3v4h-5v5H2v-7l12-12V5h2ZM20 7v5h5V7Z",
      }),
      h.path.attrs({ fill: "var(--white)", d: "M17 3h10v2H17ZM4 24h3v2H4Z" }),
    ),
];

const Events = <M>(h: Html.H<M>) => [
  h.div.class("chain"),
  h.div.class("paper").attr("hidden", ""),
  h.div.class("note", "ticket").children("Deposit"),
  ...[0, 1, 2].flatMap((index) => [
    h.div.class("target").attr("style", `left:${38 + 24 * index}%`),
    h.div.class("record", "ticket").attr("hidden", "").children(h.span, h.small),
  ]),
];

const Block = <M>(h: Html.H<M>, index: number, hidden: boolean) =>
  h.div
    .class("block")
    .attrs({ style: `left:${14 + 24 * index}%`, hidden: hidden ? "" : undefined })
    .children(
      h.svg.attr("viewBox", "0 0 40 36").children(
        h.path.attrs({
          fill: EDGE,
          d: "M0 6h4V4h6V2h6V0h8v2h6v2h6v2h4v24h-5v2h-6v2h-6v2h-6v-2h-6v-2H5v-2H0Z",
        }),
        h.path.attrs({
          fill: "var(--face)",
          d: "M2 9h4v2h6v2h6v20h-5v-2H7v-2H2Zm36 0h-4v2h-6v2h-6v20h5v-2h6v-2h5ZM6 7h6V5h6V3h4v2h6v2h6v1h-6v2h-6v1h-4v-1h-6V8H6Z",
        }),
        h.path.attrs({
          opacity: ".33",
          fill: "#35216d",
          d: "M38 9h-4v2h-6v2h-6v20h5v-2h6v-2h5Z",
        }),
        h.path.attrs({ fill: "var(--white)", d: "M3 11h3v2H3Zm0 3h2v7H3ZM17 3h6v2h-6Z" }),
        h.path.class("stamp").attrs({ fill: EDGE, d: "M8 17h7v3H8Zm0 5h5v3H8Z" }),
      ),
      h.span(index === 3 ? "head" : ""),
    );

export const GuideScene = <M>(h: Html.H<M>, slug: string) => {
  const transactions = slug === "guides/transactions";
  return h.div
    .class("guide")
    .attr("data-guide", transactions ? "transactions" : "events")
    .children(
      transactions ? Transactions(h) : Events(h),
      Array.from({ length: transactions ? 3 : 4 }, (_, index) => Block(h, index, transactions)),
      h.svg
        .class("hero")
        .attr("viewBox", "-12 -12 24 24")
        .children(h.use.attr("href", "#run-peak")),
      h.svg
        .class("sparks")
        .attrs({ viewBox: "-85 -85 170 170", stroke: EDGE, "data-hidden": "" })
        .children(h.use.attr("href", "#run-sparks")),
    );
};
