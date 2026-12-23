/**
 * The interactive examples: a tab per program, and in its panel the program beside a scene
 * that plays what it does, cue by cue (`motion/examples.ts`). The steps, as text, sit under
 * each scene; opening them in one panel opens them in all.
 *
 *     div.examples                      the scene's shapes (`Scenery`), then
 *       div.choices[role=tablist]       a tab per program
 *       div.panels                      a panel per program, the picked one shown
 *
 * The tabs follow the arrow keys, Home and End. Styles: `styles/landing/runs.css`.
 */
import { Html } from "effect/ui/html";

import { Icon } from "#components/Icon";
import { CodeLines } from "#components/markdown/Code";
import { ExampleScene } from "#components/motion/ExampleScene";
import { Scenery } from "#components/motion/Scenery";
import type { Lines } from "#domain/Fence";
import { type Run, runs } from "#landing/runs";
import { PlayExamples } from "./Play.ts";
import { Text } from "./Text.ts";

/** Each tab, so a key can move the focus to the next one. */
export const Tab = Html.ref("Runs.tab", "button");

/** The tab a key leads to from tab `index`, if the key moves at all. */
export const tabFor = (index: number, key: string): number | undefined => {
  const last = runs.length - 1;
  switch (key) {
    case "ArrowLeft":
      return index === 0 ? last : index - 1;
    case "ArrowRight":
      return index === last ? 0 : index + 1;
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return undefined;
  }
};

export interface RunsOptions<M> {
  /** Each program, highlighted at build time, in the order of `landing/runs.ts`. */
  readonly code: ReadonlyArray<Lines>;
  /** The tab picked. */
  readonly active: number;
  readonly select: (index: number) => M;
  /** Sent by a key on tab `index`; `undefined` for a key that does not move. */
  readonly press: (index: number, key: string) => M | undefined;
  /** Whether the steps are open. */
  readonly steps: boolean;
  readonly toggleSteps: (open: boolean) => M;
  readonly copy: (id: string, text: string) => M;
  readonly flash: (id: string) => string | undefined;
}

export const Runs = <M>(h: Html.H<M>, options: RunsOptions<M>) =>
  h.div
    .class("examples")
    .onMount(PlayExamples({ active: options.active }))
    .children(
      Scenery(h),
      h.div
        .class("choices")
        .attrs({ role: "tablist", "aria-label": "Interactive examples" })
        .children(
          runs.map((run, index) => {
            const selected = index === options.active;
            return h.button
              .key(run.id)
              .ref(Tab.at(index))
              .attrs({
                id: `tab-${run.id}`,
                type: "button",
                role: "tab",
                "aria-selected": `${selected}`,
                tabindex: selected ? "0" : "-1",
                "aria-controls": `panel-${run.id}`,
              })
              .on("click", options.select(index))
              .on("keydown", ({ key }) => options.press(index, key), { preventDefault: true })
              .children(Icon(h, run.icon, 19), run.label);
          }),
        ),
      h.div
        .class("panels")
        .children(
          runs.map((run, index) => Panel(h, run, index, options.code[index] ?? [], options)),
        ),
    );

const Panel = <M>(h: Html.H<M>, run: Run, index: number, lines: Lines, options: RunsOptions<M>) => {
  const shown = index === options.active;
  const flash = options.flash(run.id);
  return h.div
    .key(run.id)
    .attrs({
      id: `panel-${run.id}`,
      role: "tabpanel",
      "aria-labelledby": `tab-${run.id}`,
      tabindex: "0",
      "data-inactive": shown ? undefined : "",
      inert: shown ? undefined : "",
      "data-duration": `${run.duration}`,
    })
    .children(
      h.h3(run.title),
      h.p.class("description").children(Text(h, run.description)),
      h.div.class("pair").children(
        h.div.class("program").children(
          h.div.class("bar").children(
            Icon(h, "code", 17),
            run.file,
            h.button
              .attrs({
                type: "button",
                "data-copy": "",
                "data-copied": flash === undefined ? undefined : "",
                "aria-label": `Copy ${run.file} code`,
              })
              .on("click", options.copy(run.id, run.code))
              .children(
                Icon(h, "copy", 17),
                h.span
                  .class("copy-label")
                  .attr("aria-live", "polite")
                  .children(flash ?? ""),
              ),
          ),
          h.pre
            .class("code-dark")
            .attrs({ tabindex: "0", "aria-label": `${run.api} in TypeScript` })
            .children(h.code(CodeLines(h, lines))),
        ),
        Player(h, run),
      ),
      h.div.class("learn").children(
        h.a.attr("href", run.href).children(`${run.link} `, Icon(h, "arrow", 17)),
        h.details
          .open(options.steps)
          .on("toggle", ({ open }) => options.toggleSteps(open))
          .children(
            h.summary("Read the steps ", Icon(h, "chevron", 16)),
            h.div
              .class("transcript")
              .children(
                h.ol(run.cues.map(([, text]) => h.li(Text(h, text)))),
                h.p(Text(h, run.done)),
              ),
          ),
        h.p.class("note").children("Simulated values and timings."),
      ),
    );
};

/** The scene, its cue and its buttons: the runtime drives all three. */
const Player = <M>(h: Html.H<M>, run: Run) =>
  h.div.class("player").children(
    h.div.class("stage").children(ExampleScene(h, run.id)),
    h.div.class("controls").children(
      h.b.attr("data-status", "").children(
        run.cues.map(([at, text, line]) =>
          h.span
            .attrs({
              "data-at": `${at}`,
              "data-line": `${line}`,
              "aria-hidden": `${at !== 0}`,
            })
            .children(Text(h, text)),
        ),
      ),
      h.button
        .attrs({ type: "button", "data-action": "Play", "aria-label": "Play", title: "Play" })
        .children(Icon(h, "play", 17).class("play"), Icon(h, "pause", 19).class("pause")),
      h.button
        .attrs({ type: "button", "aria-label": "Replay", title: "Replay", "data-replay": "" })
        .children(Icon(h, "retry", 18)),
    ),
  );
