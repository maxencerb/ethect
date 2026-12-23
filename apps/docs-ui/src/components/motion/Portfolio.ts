/**
 * The portfolio read: a balance per token and the block number, in one `eth_call`, for a
 * portfolio of 3, 20 or 500 tokens. Picking a size keeps the time; the counts above the scene
 * follow it.
 *
 *     ::Portfolio
 */
import type { Html } from "effect/ui/html";

import { duration, initialSize, portfolioSizes, stages, totals } from "#motion/portfolio";
import { Playback } from "./Playback.ts";
import { PortfolioScene } from "./PortfolioScene.ts";

const cases = portfolioSizes.map((tokens) => ({
  label: `${tokens} tokens`,
  tokens,
  duration,
  stages: stages.map(({ start, name, title, caption, trace }) => ({
    start,
    name,
    title,
    caption: caption(tokens),
    trace: trace(tokens),
  })),
}));

const initial = portfolioSizes.indexOf(initialSize);

const Count = <M>(h: Html.H<M>, detail: string, what: string) =>
  h.span(
    h.b.attr("data-total", "").children(`${initialSize + 1}`),
    " ",
    h.span.class("detail").children(`${detail} `),
    what,
  );

const Counts = <M>(h: Html.H<M>) =>
  h.div
    .class("counts")
    .children(
      Count(h, "inner", "calls"),
      h.span.attr("aria-hidden", "true").children("→"),
      h.span(h.b("1"), " eth_call"),
      h.span.attr("aria-hidden", "true").children("→"),
      Count(h, "decoded", "values"),
    );

export const Portfolio = <M>(h: Html.H<M>) =>
  Playback(h, {
    player: "portfolio",
    scene: "portfolio",
    label: "Simulated portfolio read",
    choiceLabel: "Portfolio size",
    cases,
    initial,
    stage: [Counts(h), PortfolioScene(h)],
    transcript: [
      h.ul(totals.map((line) => h.li(line))),
      h.p(h.strong(`With ${initialSize} tokens:`)),
      h.ol(
        (cases[initial]?.stages ?? []).map(({ title, caption, trace }) =>
          h.li(h.strong(`${title}.`), ` ${caption} `, h.code(trace)),
        ),
      ),
    ],
  });
