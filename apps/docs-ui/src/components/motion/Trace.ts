/**
 * An execution trace: "Under the hood" as a scene the reader plays, one case per path a call
 * can take, with every step as text under it.
 *
 *     ::Trace
 *
 * Its data is the page's (`motion/trace.ts`, keyed by slug): the build exports it from the
 * page's module, so a page ships its own trace and no other.
 */
import type { Html } from "effect/ui/html";

import { Inline } from "#components/Inline";
import { describeMove } from "#motion/demo";
import type { Trace as TraceData } from "#motion/trace";
import { Playback } from "./Playback.ts";
import { TraceStage } from "./TraceStage.ts";

/** Each step of a path lasts as long. */
const STEP = 3;

const Transcript = <M>(h: Html.H<M>, { paths }: TraceData) =>
  paths.map(({ label, steps, summary, demo }) =>
    h.div
      .class("path")
      .children(
        h.p(h.strong(`${label}.`), " ", h.span(Inline(h, summary))),
        demo !== undefined && h.p("Example with ", h.code(demo.api)),
        h.ol
          .attr("aria-label", label)
          .children(
            steps.map(([actor, text], index) =>
              h.li(
                h.strong(`${actor}:`),
                " ",
                h.span(Inline(h, text)),
                demo?.moves[index] !== undefined && h.div(h.code(describeMove(demo.moves[index]))),
              ),
            ),
          ),
      ),
  );

export const Trace = <M>(h: Html.H<M>, slug: string, trace: TraceData) =>
  Playback(h, {
    player: "trace",
    scene: slug.replaceAll("/", "-"),
    label: "Simulated execution trace",
    choiceLabel: "Execution path",
    cases: trace.paths.map(({ label, steps, names, summary }) => ({
      label,
      summary,
      duration: steps.length * STEP,
      stages: steps.map(([actor, caption, title], index) => ({
        start: index * STEP,
        name: names[index] ?? "",
        title: `${actor} · ${title}`,
        caption,
      })),
    })),
    intro: h.p(h.strong(Inline(h, trace.question))),
    stage: [TraceStage(h, slug, trace)],
    transcript: Transcript(h, trace),
  });
