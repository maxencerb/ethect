/**
 * A player: a scene, the controls that move through it, and the caption of each stage. It is
 * the frame of an execution trace (`Trace.ts`) and of the portfolio read (`Portfolio.ts`).
 *
 *     div.playback                       the `Play` mount starts it (`motion/playback.ts`)
 *       intro                            what the player answers
 *       div.not-content
 *         div.inline-player > div.player
 *           .choices, .summaries         one case per path, when there are several
 *           stage                        the scene, `aria-hidden`
 *           .controls, .tracks           play, seek, step; a button per stage
 *           .caption                     the stage's title and text, for every stage
 *         dialog                         the player moves in here when expanded
 *       details                          the whole story, as text
 *
 * Every case and stage is in the HTML, the others hidden: the runtime only flips attributes.
 * Styles: `styles/motion/playback.css`.
 */
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { Icon } from "#components/Icon";
import { Inline } from "#components/Inline";
import { timestamp } from "#motion/time";
import { Play, type Player } from "./Play.ts";

export interface Stage {
  readonly start: number;
  readonly name: string;
  readonly title: string;
  readonly caption: string;
  /** The call behind the stage, shown under the caption. */
  readonly trace?: string;
}

export interface Case {
  readonly label: string;
  readonly summary?: string;
  /** A portfolio size: its choices name sizes. */
  readonly tokens?: number;
  readonly duration: number;
  readonly stages: ReadonlyArray<Stage>;
}

export interface PlaybackOptions<M> {
  readonly player: Player;
  /** Names the scene for the page's styles and tests. */
  readonly scene: string;
  readonly label: string;
  readonly choiceLabel: string;
  readonly cases: ReadonlyArray<Case>;
  readonly initial?: number;
  readonly intro?: View.Content<M>;
  readonly stage: View.Children<M, never>;
  readonly transcript: View.Children<M, never>;
}

const hidden = (hide: boolean) => (hide ? "" : undefined);

const Choices = <M>(h: Html.H<M>, { cases, choiceLabel }: PlaybackOptions<M>, initial: number) => [
  h.div
    .class("choices", "interactive", cases[initial]?.tokens !== undefined && "sizes")
    .attrs({ role: "group", "aria-label": choiceLabel })
    .children(
      h.strong(choiceLabel),
      cases.map(({ label, tokens, summary }, index) =>
        h.button
          .attrs({
            type: "button",
            "data-case": `${index}`,
            "data-tokens": tokens === undefined ? undefined : `${tokens}`,
            "aria-description": summary?.replaceAll("`", ""),
            "aria-pressed": `${index === initial}`,
          })
          .children(label),
      ),
    ),
  cases[initial]?.summary !== undefined &&
    h.div
      .class("summaries", "interactive")
      .attr("aria-live", "polite")
      .children(
        cases.map(({ summary = "" }, index) =>
          h.p.attr("aria-hidden", `${index !== initial}`).children(Inline(h, summary)),
        ),
      ),
];

const Controls = <M>(h: Html.H<M>, cases: ReadonlyArray<Case>, initial: number) => {
  const duration = cases[initial]?.duration ?? 0;
  const key = (label: string, ...attrs: ReadonlyArray<[string, string]>) =>
    h.button.attrs({
      type: "button",
      "aria-label": label,
      title: label,
      ...Object.fromEntries(attrs),
    });
  return h.div.class("controls", "interactive").children(
    h.div.class("scrub").children(
      h.div
        .class("rail")
        .attr("aria-hidden", "true")
        .children(
          cases.map(({ stages, duration }, index) =>
            h.span
              .attr("hidden", hidden(index !== initial))
              .children(
                stages
                  .slice(1)
                  .map(({ start }) => h.i.attr("style", `left:${(start / duration) * 100}%`)),
              ),
          ),
        ),
      h.input.attrs({
        type: "range",
        min: "0",
        max: `${duration}`,
        step: "0.1",
        value: "0",
        "aria-label": "Playback position",
      }),
    ),
    h.div.class("keys").children(
      key("Play", ["data-play", "Play"]).children(
        Icon(h, "play", 18).class("play"),
        Icon(h, "pause", 18).class("pause"),
        Icon(h, "retry", 18).class("retry"),
      ),
      key("Previous stage", ["data-previous", ""], ["aria-disabled", "true"]).children(
        Icon(h, "prev", 18),
      ),
      key("Next stage", ["data-next", ""]).children(Icon(h, "next", 18)),
      h.span
        .class("time")
        .children(
          h.span.attr("data-time", "").children("0:00"),
          " / ",
          h.span.attr("data-duration", "").children(timestamp(duration)),
        ),
      h.div.class("actions").children(
        h.button
          .attrs({
            type: "button",
            "data-repeat": "",
            "aria-label": "Replay current stage",
            title: "Replay current stage",
          })
          .children(Icon(h, "retry", 16), "Replay stage"),
        h.button
          .attrs({ type: "button", "data-restart": "", title: "Restart from the beginning" })
          .children("Restart"),
        h.select
          .attrs({ "aria-label": "Playback speed", title: "Playback speed" })
          .children(
            [0.5, 1, 1.5, 2].map((rate) =>
              h.option
                .attrs({ value: `${rate}`, selected: rate === 1 ? "" : undefined })
                .children(`${rate}×`),
            ),
          ),
        key("Expand player", ["data-expand", ""], ["aria-haspopup", "dialog"]).children(
          Icon(h, "expand", 18).class("expand"),
          Icon(h, "close", 18).class("close"),
        ),
      ),
    ),
  );
};

const Tracks = <M>(h: Html.H<M>, cases: ReadonlyArray<Case>, initial: number) =>
  h.div.class("tracks", "interactive").children(
    cases.map(({ stages, duration }, path) =>
      h.div
        .class("steps")
        .attrs({
          role: "group",
          "aria-label": "Playback stages",
          "data-length": `${duration}`,
          "aria-hidden": `${path !== initial}`,
        })
        .children(
          stages.map(({ start, name, title }, index) =>
            h.button
              .attrs({
                type: "button",
                "data-start": `${start}`,
                "aria-pressed": `${path === initial && index === 0}`,
                "aria-label": `Stage ${index + 1}, ${name}: ${title}`,
                title,
              })
              .children(
                h.small.attr("aria-hidden", "true").children(String(index + 1).padStart(2, "0")),
                " ",
                h.span(name),
              ),
          ),
        ),
    ),
  );

const Captions = <M>(h: Html.H<M>, cases: ReadonlyArray<Case>, initial: number) =>
  h.div
    .class("caption")
    .attrs({ "aria-live": "polite", "aria-atomic": "true" })
    .children(
      cases.flatMap(({ stages }, path) =>
        stages.map((stage, index) =>
          h.div
            .attrs({ "data-path": `${path}`, "aria-hidden": `${path !== initial || index !== 0}` })
            .children(
              h.strong(stage.title),
              h.p(Inline(h, stage.caption)),
              stage.trace !== undefined && h.code.attr("tabindex", "0").children(stage.trace),
            ),
        ),
      ),
    );

export const Playback = <M>(h: Html.H<M>, options: PlaybackOptions<M>) => {
  const { cases, initial = 0 } = options;
  return h.div
    .class("playback")
    .attr("data-hood-scene", options.scene)
    .onMount(Play({ player: options.player }))
    .children(
      options.intro,
      h.div
        .class("not-content")
        .attr("data-pagefind-ignore", "")
        .children(
          h.div.class("inline-player").children(
            h.div
              .class("player")
              .attrs({ role: "group", "aria-label": options.label })
              .children(
                cases.length > 1 && Choices(h, options, initial),
                options.stage,
                Controls(h, cases, initial),
                Tracks(h, cases, initial),
                Captions(h, cases, initial),
              ),
          ),
          h.dialog.attr("aria-label", `Expanded player: ${options.label}`),
        ),
      h.details.children(h.summary("Read the full trace"), options.transcript),
    );
};
