/**
 * One example told as a picture, on a 680 by 288 board: a batch of reads, a transfer, a
 * rejected signature, a read retried, or a subscription. The landing page plays the first four
 * beside their programs; a trace plays `watch`. Each moving part is named by `data-part`, which
 * the runtime (`motion/example-motion.ts`) looks up.
 *
 * Styles: `styles/motion/example.css`.
 */
import type { Html } from "effect/ui/html";

import type { Story } from "#motion/example-motion";

interface SignOptions {
  readonly part?: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly fill?: string;
  readonly ink?: string;
  readonly text: string;
}

/** A label on a raised board, centred on `left`, `top`. */
const Sign = <M>(h: Html.H<M>, options: SignOptions) => {
  const { part, left, top, width, fill = "var(--white)", ink = "var(--ink)", text } = options;
  return h.g.attrs({ transform: `translate(${left} ${top})`, "data-part": part, fill }).children(
    h.rect.attrs({
      x: `${-width / 2}`,
      y: "-14",
      width: `${width}`,
      height: "34",
      rx: "6",
      fill: "var(--ink)",
      stroke: "none",
    }),
    h.rect.attrs({
      x: `${-width / 2}`,
      y: "-17",
      width: `${width}`,
      height: "34",
      rx: "6",
      "stroke-width": "2.4",
    }),
    h.svgText.attrs({ x: "0", y: "6", fill: ink }).children(text),
  );
};

const hidden = { visibility: "hidden" } as const;

/** The mascot, standing at `x`, `y`. */
const Peak = <M>(h: Html.H<M>, x: number, y: number, scale: number) =>
  h.use.attrs({
    "data-part": "peak",
    href: "#run-peak",
    transform: `translate(${x} ${y}) scale(${scale})`,
  });

/** A node: three servers in a rack, each with a light the runtime turns on. */
const Rack = <M>(h: Html.H<M>, light: (index: number) => string) =>
  [0, 1, 2].map((index) =>
    h.g.attrs({ transform: `translate(0 ${index * 32 - 32})`, "stroke-width": "2" }).children(
      h.rect.attrs({
        "data-part": light(index),
        x: "-45",
        y: "-13",
        width: "90",
        height: "26",
        fill: "var(--lilac)",
      }),
      h.rect.attrs({ x: "-37", y: "-5", width: "10", height: "10", fill: "var(--white)" }),
      h.path.attrs({ d: "M-15 0h49", "stroke-width": "5", "stroke-dasharray": "5 4" }),
    ),
  );

const reads = [
  ["symbol()", "USDC", "var(--mint)"],
  ["decimals()", "6", "var(--lilac)"],
  ["balanceOf()", "42191050n", "#ffa9bc"],
] as const;

const Batch = <M>(h: Html.H<M>) => [
  Sign(h, {
    part: "heading",
    left: 340,
    top: 27,
    width: 310,
    text: "Collect token reads",
    fill: "var(--ink)",
    ink: "var(--white)",
  }),
  h.path.attrs({
    d: "M122 177H580",
    stroke: "#887aca",
    "stroke-width": "2",
    "stroke-dasharray": "5 7",
  }),
  h.g.attrs({ "data-part": "node", transform: "translate(589 176)" }).children(
    h.path.attrs({ d: "M-51-51h102V51H-51Z", fill: "#53489d", "stroke-width": "4" }),
    Rack(h, (index) => `light-${index}`),
  ),
  Sign(h, { part: "block", left: 578, top: 91, width: 184, text: "Node · latest" }),
  h.g.attrs({ "data-part": "execute", ...hidden }).children(
    h.rect.attrs({
      x: "-128",
      y: "-39",
      width: "256",
      height: "78",
      rx: "8",
      fill: "var(--white)",
    }),
    h.svgText.attr("y", "-9").children("symbol · decimals"),
    h.svgText.attr("y", "18").children("balanceOf"),
  ),
  ...reads.flatMap(([method, , colour], index) => [
    h.rect.attrs({
      "data-part": `slot-${index}`,
      ...hidden,
      x: "16",
      y: `${86 + index * 46}`,
      rx: "6",
      width: "178",
      height: "34",
      stroke: "var(--slot)",
      "stroke-width": "2",
      "stroke-dasharray": "5 5",
      fill: "none",
    }),
    Sign(h, {
      part: `read-${index}`,
      left: 105,
      top: 103 + index * 46,
      width: 178,
      fill: colour,
      text: method,
    }),
  ]),
  h.g.attrs({ "data-part": "packet", ...hidden }).children(
    h.rect.attrs({ "data-part": "wrap", x: "-85", y: "-38", width: "170", height: "76", rx: "7" }),
    h.path.attrs({ "data-part": "lid", "stroke-width": "2.4" }),
    h.g.attr("data-part", "seal").children(
      h.rect.attrs({
        x: "-75",
        y: "-25",
        width: "150",
        height: "50",
        fill: "var(--white)",
        rx: "6",
        "stroke-width": "2",
      }),
      h.svgText.attrs({ "data-part": "message", y: "-4" }).children("aggregate3"),
      h.svgText.attrs({ "data-part": "count", y: "19" }).children("3 calls"),
    ),
    h.svgText.attrs({ "data-part": "decode", y: "16" }).children("Decode"),
  ),
  Peak(h, 335, 116, 2.5),
  ...reads.map(([, value, colour], index) =>
    h.g.attrs({ "data-part": `result-${index}`, ...hidden }).children(
      Sign(h, { part: `value-${index}`, left: 0, top: 0, width: 178, fill: colour, text: value }),
      Sign(h, {
        part: `raw-${index}`,
        left: 0,
        top: 0,
        width: 178,
        fill: "var(--ink)",
        ink: "var(--white)",
        text: "0x…",
      }),
    ),
  ),
];

const Send = <M>(h: Html.H<M>) => [
  ...["Wallet", "Node", "Block"].map((label, index) =>
    Sign(h, {
      part: `station-${index}`,
      left: 112 + index * 228,
      top: 37,
      width: 120,
      text: label,
      fill: index === 0 ? "var(--gold)" : "var(--white)",
    }),
  ),
  h.path.attrs({ d: "M110 154H565", stroke: "#817ab6", "stroke-width": "4" }),
  h.path.attrs({
    d: "M219 146l9 8-9 8 M450 146l9 8-9 8",
    fill: "none",
    stroke: "#655aad",
    "stroke-width": "4",
  }),
  h.g.attr("transform", "translate(112 177)").children(
    h.rect.attrs({ x: "-70", y: "-34", width: "140", height: "72", fill: "#7857d0", rx: "11" }),
    h.rect.attrs({
      x: "-62",
      y: "-45",
      width: "121",
      height: "50",
      fill: "var(--white)",
      rx: "6",
    }),
    h.rect.attrs({
      x: "-70",
      y: "-17",
      width: "140",
      height: "62",
      fill: "var(--lilac)",
      rx: "7",
    }),
    h.rect.attrs({ x: "22", y: "-6", width: "51", height: "28", fill: "var(--gold)", rx: "6" }),
    h.circle.attrs({ cx: "37", cy: "8", r: "5" }),
  ),
  ...[0, 1, 2].map((index) =>
    h.g.attr("transform", `translate(274 ${136 + index * 32})`).children(
      h.rect.attrs({
        width: "132",
        height: "29",
        fill: index === 2 ? "#8572c8" : "#c4b8ff",
        rx: "4",
      }),
      h.rect.attrs({
        "data-part": `light-${index}`,
        x: "10",
        y: "8",
        width: "13",
        height: "13",
        rx: "2",
        "stroke-width": "1",
      }),
      h.path.attr("d", "M36 14h68"),
    ),
  ),
  h.g.attrs({ "data-part": "block", transform: "translate(568 164)" }).children(
    h.rect.attrs({ x: "-75", y: "-60", width: "150", height: "120", fill: "#69599f", rx: "9" }),
    h.rect.attrs({
      "data-part": "page",
      x: "-68",
      y: "-54",
      width: "136",
      height: "104",
      fill: "#e3dafb",
      rx: "6",
    }),
    h.rect.attrs({ x: "-56", y: "-44", width: "112", height: "20", fill: "#a494d1", rx: "4" }),
    h.rect.attrs({
      "data-part": "entry",
      x: "-56",
      y: "-13",
      width: "112",
      height: "29",
      fill: "var(--white)",
      rx: "4",
    }),
    h.svgText.attrs({ "data-part": "included", y: "8" }).children("…"),
    h.rect.attrs({ x: "-56", y: "26", width: "112", height: "14", fill: "#968ac6", rx: "4" }),
  ),
  h.g.attrs({ "data-part": "transfer", transform: "translate(112 110)" }).children(
    h.rect.attrs({
      x: "-62",
      y: "-24",
      width: "124",
      height: "48",
      rx: "6",
      fill: "var(--white)",
    }),
    h.svgText.attr("y", "-3").children("Transfer"),
    h.path.attrs({ d: "M-42 10h49", stroke: "#998bd0" }),
    h.g
      .attrs({ "data-part": "signature", ...hidden })
      .children(
        h.circle.attrs({ r: "13", fill: "var(--mint)" }),
        h.use.attrs({ href: "#run-check", transform: "scale(.76)" }),
      ),
  ),
  Peak(h, 199, 153, 2.33),
  h.g
    .attrs({ "data-part": "stamp", ...hidden, fill: "var(--rose)" })
    .children(
      h.rect.attrs({ x: "-8", y: "-12", width: "16", height: "16", rx: "5" }),
      h.rect.attrs({ x: "-18", y: "1", width: "36", height: "9", rx: "3" }),
    ),
  Sign(h, { part: "wallet", left: 112, top: 255, width: 128, text: "Sign?" }),
  Sign(h, { part: "pending", left: 340, top: 255, width: 153, text: "Waiting" }),
  Sign(h, { part: "number", left: 568, top: 255, width: 163, text: "Next block" }),
  h.g
    .attrs({ "data-part": "hash", ...hidden })
    .children(Sign(h, { left: 0, top: 0, width: 167, text: "0x9f3c…e21a", fill: "var(--gold)" })),
  h.g.attrs({ "data-part": "receipt", ...hidden }).children(
    h.path.attrs({
      d: "M-63-36H63V34L50 27 38 34 25 27 13 34 0 27-13 34-25 27-38 34-50 27-63 34Z",
      fill: "var(--white)",
    }),
    h.svgText.attr("y", "-11").children("Receipt"),
    h.path.attrs({ d: "M-46 6H2M-46 16H-8", stroke: "#9785c6" }),
    h.g
      .attr("transform", "translate(32 10) scale(.84)")
      .children(h.circle.attrs({ r: "15", fill: "var(--mint)" }), h.use.attr("href", "#run-check")),
  ),
];

const Reject = <M>(h: Html.H<M>) => [
  h.circle.attrs({ cx: "580", cy: "63", r: "29", fill: "var(--sun)", stroke: "none" }),
  h.path.attrs({ d: "M0 231H680V288H0Z", fill: "#a1769e", stroke: "none" }),
  h.path.attrs({ d: "M-4 226H684V243H-4Z", fill: "#e0af99" }),
  h.path.attrs({
    d: Array.from({ length: 20 }, (_, index) => `M${index * 36} 228v12`).join(""),
    stroke: "#98657a",
    "stroke-width": "2",
  }),
  h.g.attr("transform", "translate(528 0)").children(
    h.rect.attrs({ x: "-77", y: "96", width: "154", height: "130", fill: "#7662a3" }),
    h.rect.attrs({ x: "-49", y: "104", width: "97", height: "122", fill: "#393354" }),
    h.path.attrs({
      d: "M-92 99V79H-74V57H-50V79H-13V57H13V79H50V57H74V79H92V99Z",
      fill: "var(--lilac)",
    }),
    h.rect.attrs({ x: "-85", y: "99", width: "170", height: "15", fill: "var(--white)" }),
    h.g.attrs({ "data-part": "gate", ...hidden }).children(
      [0, 1, 2, 3, 4].map((index) =>
        h.rect.attrs({ x: `${-43 + index * 19}`, width: "10", height: "105", fill: "#a694cd" }),
      ),
      h.rect.attrs({ x: "-48", y: "65", width: "96", height: "11", fill: "var(--rose)", rx: "2" }),
    ),
    Sign(h, { left: 0, top: 46, width: 117, text: "Wallet" }),
    h.g
      .attr("transform", "translate(0 155)")
      .children(
        h.circle.attrs({ "data-part": "prompt", r: "21", fill: "var(--gold)" }),
        h.svgText.attrs({ "data-part": "question", y: "8" }).children("?"),
        h.use.attrs({ "data-part": "declined", href: "#run-cross", ...hidden }),
      ),
  ),
  Sign(h, { part: "outcome", left: 528, top: 264, width: 193, text: "Sign deposit?" }),
  h.g
    .attrs({ "data-part": "coin", ...hidden })
    .children(
      h.circle.attrs({ r: "16", fill: "var(--gold)" }),
      h.path.attrs({ d: "M0-11 8 1 0 11-8 1Z", fill: "var(--white)", "stroke-width": "1.8" }),
      h.path.attrs({ d: "M-7 1 0 4 7 1", fill: "none", "stroke-width": "1.5" }),
    ),
  Peak(h, 78, 190, 2.75),
  h.g
    .attrs({ "data-part": "basket", ...hidden })
    .children(
      h.path.attrs({ d: "M-55-9H55L41 36H-41Z", fill: "var(--gold)" }),
      h.path.attrs({ d: "M-22-5l7 34M0-5v34M22-5l-7 34", stroke: "#ac6425" }),
      h.rect.attrs({ x: "-62", y: "-16", width: "124", height: "12", fill: "#ffec9c", rx: "4" }),
      h.rect.attrs({ x: "-59", y: "-5", width: "118", height: "28", rx: "3" }),
      h.svgText.attrs({ y: "15", fill: "var(--white)" }).children("catchTag"),
    ),
  h.g.attrs({ "data-part": "failure", ...hidden }).children(
    h.rect.attrs({
      x: "-103",
      y: "-19",
      width: "206",
      height: "38",
      fill: "var(--rose)",
      rx: "6",
    }),
    h.svgText.attr("y", "6").children("SignerRejected"),
  ),
  h.g
    .attrs({ "data-part": "reply", ...hidden })
    .children(
      h.path.attrs({ d: "M-152-27H152V26H20L0 45V26H-152Z", fill: "var(--mint)" }),
      h.svgText.attr("y", "7").children("You declined to sign"),
    ),
];

const Retry = <M>(h: Html.H<M>) => [
  Sign(h, { part: "status", left: 340, top: 32, width: 352, text: "Reading balance…" }),
  h.path.attrs({ d: "M88 156H592", "stroke-width": "14" }),
  h.path.attrs({ d: "M88 156H592", stroke: "#b7b2d8", "stroke-width": "9" }),
  h.path.attrs({ "data-part": "distance", stroke: "var(--gold)", "stroke-width": "9" }),
  ...[172, 424].map((middle, index) =>
    h.g
      .attrs({ "data-part": `wait-${index}`, ...hidden, transform: `translate(${middle} 156)` })
      .children(
        h.rect.attrs({ x: "-53", y: "-15", width: "106", height: "30", rx: "7" }),
        h.svgText.attrs({ y: "6", fill: "var(--ink)" }).children(index ? "500 ms" : "250 ms"),
      ),
  ),
  ...[88, 256, 592].map((position, index) =>
    h.g.attr("transform", `translate(${position} 156)`).children(
      h.g.attr("data-part", `marker-${index}`).children(
        h.circle.attrs({
          r: "22",
          fill: index === 0 ? "var(--gold)" : "var(--white)",
          "data-part": `dot-${index}`,
        }),
        h.circle.attrs({
          r: "4",
          "data-part": `idle-${index}`,
          visibility: index === 0 ? "hidden" : "visible",
        }),
        h.path.attrs({
          "data-part": `busy-${index}`,
          d: "M-10 0a10 10 0 1 1 10 10",
          fill: "none",
          "stroke-width": "3.5",
          visibility: index === 0 ? "visible" : "hidden",
        }),
        h.use.attrs({
          "data-part": `result-${index}`,
          href: index === 2 ? "#run-check" : "#run-cross",
          transform: "scale(1.3)",
          ...hidden,
        }),
      ),
      h.rect.attrs({
        x: "-68",
        y: "37",
        width: "136",
        height: "61",
        rx: "8",
        fill: "var(--card)",
        "stroke-width": "2",
      }),
      h.svgText.attrs({ y: "61", fill: "var(--title)" }).children(`Attempt ${index + 1}`),
      h.svgText
        .attrs({ y: "85", "data-part": `attempt-${index}`, fill: "var(--muted)" })
        .children(index === 0 ? "Reading" : "Waiting"),
    ),
  ),
  Peak(h, 88, 101, 2.3),
];

const Watch = <M>(h: Html.H<M>) => [
  Sign(h, { left: 83, top: 32, width: 142, text: "App" }),
  Sign(h, { left: 597, top: 32, width: 142, text: "Node" }),
  Sign(h, {
    part: "heading",
    left: 340,
    top: 32,
    width: 310,
    text: "Subscribe →",
    fill: "var(--ink)",
    ink: "var(--white)",
  }),
  h.path.attrs({
    d: "M140 145H540",
    stroke: "#9584ce",
    "stroke-width": "4",
    "stroke-dasharray": "6 8",
  }),
  h.path.attrs({
    "data-part": "wire",
    d: "M140 145H540",
    stroke: "var(--mint)",
    "stroke-width": "4",
    ...hidden,
  }),
  h.g.attr("transform", "translate(82 145)").children(
    h.path.attrs({ d: "M-21 26H21V50H40V58H-40V50H-21Z", fill: "var(--lilac)" }),
    h.rect.attrs({
      x: "-61",
      y: "-55",
      width: "122",
      height: "98",
      rx: "6",
      fill: "var(--lilac)",
    }),
    h.rect.attrs({ x: "-51", y: "-45", width: "102", height: "74", rx: "3" }),
    h.svgText.attrs({ "data-part": "console", y: "-1", fill: "var(--mint)" }).children(">_"),
    h.path.attrs({ d: "M33 36h16", stroke: "var(--white)" }),
  ),
  h.g.attr("transform", "translate(598 145)").children(
    h.rect.attrs({ x: "-51", y: "-52", width: "102", height: "104", fill: "#53489d" }),
    [0, 1, 2].map((index) =>
      h.g.attrs({ transform: `translate(0 ${32 * (index - 1)})`, "stroke-width": "2" }).children(
        h.rect.attrs({ x: "-46", y: "-13", width: "92", height: "26", fill: "var(--lilac)" }),
        h.rect.attrs({
          "data-part": `bulb-${index}`,
          x: "-38",
          y: "-5",
          width: "10",
          height: "10",
          fill: "var(--white)",
        }),
        h.path.attrs({ d: "M-15 0h49", "stroke-width": "5", "stroke-dasharray": "5 4" }),
      ),
    ),
  ),
  Sign(h, { part: "counter", left: 83, top: 249, width: 142, text: "0 of 3" }),
  Sign(h, { part: "socket", left: 597, top: 249, width: 142, text: "Opening" }),
  ...[0, 1, 2].map((index) =>
    h.rect.attrs({
      x: `${185 + 108 * index}`,
      y: "203",
      width: "92",
      height: "71",
      rx: "8",
      stroke: "var(--slot)",
      "stroke-width": "2",
      "stroke-dasharray": "5 5",
      fill: "none",
    }),
  ),
  h.g.attrs({ "data-part": "message", transform: "translate(235 145)" }).children(
    h.rect.attrs({
      x: "-83",
      y: "-23",
      width: "166",
      height: "46",
      rx: "6",
      fill: "var(--gold)",
      "data-part": "paper",
    }),
    h.svgText.attrs({ y: "7", "data-part": "payload" }).children("newHeads"),
  ),
  ...[104, 104, 105, 106].map((number, index) =>
    h.g.attrs({ "data-part": `head-${index}`, ...hidden }).children(
      h.path.attrs({ d: "M-39-21L-15-33H39L18-21Z", fill: "var(--white)" }),
      h.path.attrs({ d: "M18-21L39-33V14L18 26Z", fill: index === 1 ? "#c3527b" : "#459f9b" }),
      h.rect.attrs({
        x: "-39",
        y: "-21",
        width: "57",
        height: "47",
        fill: index === 1 ? "var(--rose)" : "var(--mint)",
      }),
      h.svgText.attrs({ x: "-10", y: "10" }).children(`${number}`),
    ),
  ),
  Peak(h, 235, 92, 2.4),
];

const Story = <M>(h: Html.H<M>, story: Story) => {
  switch (story) {
    case "batch":
      return Batch(h);
    case "send":
      return Send(h);
    case "reject":
      return Reject(h);
    case "retry":
      return Retry(h);
    case "watch":
      return Watch(h);
  }
};

export const ExampleScene = <M>(h: Html.H<M>, story: Story) =>
  h.svg
    .class("example-scene")
    .attrs({
      "data-story": story,
      width: "680",
      height: "288",
      viewBox: "0 0 680 288",
      "aria-hidden": "true",
      "text-anchor": "middle",
      fill: "var(--ink)",
      stroke: "var(--ink)",
      "stroke-linejoin": "round",
      "stroke-linecap": "round",
      "stroke-width": "3",
    })
    .children(
      h.use.attr("href", "#run-vista"),
      Story(h, story),
      h.use.attrs({ "data-part": "sparks", href: "#run-sparks", ...hidden }),
    );
