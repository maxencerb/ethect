/**
 * The player of the Under the hood traces, as a Model, the Messages its controls send, and a
 * pure `update`. The DOM is not here: `playback.ts` turns events into Messages and renders the
 * Model. The time is a `Clock`, which also takes the frames and the reduced-motion setting.
 *
 * A player holds one track per case (the paths of a trace, the sizes of the portfolio). Each
 * track has a duration and the start time of each stage. Stepping to a stage plays it to the
 * next stage's start and stops there (`stop`), showing the stage's last frame rather than the
 * first of the next one.
 */
import { Data, Effect, Scope, Stream, SubscriptionRef } from "effect";

import type { Browser } from "../../client/browser.ts";
import * as Clock from "./clock.ts";

export interface Track {
  readonly duration: number;
  /** The start time of each stage, in seconds; the first is 0. */
  readonly starts: ReadonlyArray<number>;
}

export interface Config {
  readonly tracks: ReadonlyArray<Track>;
  /** Keep the time when the case changes (the portfolio sizes), instead of a fresh start. */
  readonly preserveTime: boolean;
}

export interface Model extends Clock.Clock {
  /** The track shown. */
  readonly path: number;
  /** The end of the stage stepped to, while the player stops there. */
  readonly stop: number | undefined;
  /** Shown in the full-screen dialog. */
  readonly expanded: boolean;
}

export type Message = Data.TaggedEnum<{
  /** The play button: play, pause or replay. */
  Toggle: {};
  /** The position slider was moved. */
  Seek: { readonly time: number };
  /** The position slider was grabbed. */
  Hold: {};
  /** Play one stage of the track. */
  Step: { readonly stage: number };
  Previous: {};
  Next: {};
  Repeat: {};
  Restart: {};
  /** Show another case. */
  Choose: { readonly path: number };
  Speed: { readonly rate: number };
  /** The expand button: open or close the dialog. */
  Expand: {};
  /** The dialog was closed (Escape, or the close button). */
  Collapse: {};
}>;
export const Message = Data.taggedEnum<Message>();

export const init = (config: Config, path: number): Model => ({
  ...Clock.make(config.tracks[path].duration),
  path,
  stop: undefined,
  expanded: false,
});

/** The time drawn: just before `stop` while the player rests there, so the stage stays shown. */
export const frame = (model: Model) =>
  model.time === model.stop && model.time < model.duration ? model.time - 0.001 : model.time;

/** The stage the drawn time is in. */
export const stage = (config: Config, model: Model) =>
  config.tracks[model.path].starts.findLastIndex((start) => start <= frame(model));

const step = (config: Config, model: Model, index: number): Model => {
  const { starts } = config.tracks[model.path];
  if (index < 0 || index >= starts.length) return model;
  const stop = starts[index + 1] ?? model.duration;
  return Clock.play(Clock.seek({ ...model, stop }, starts[index]), stop);
};

const jump = (model: Model, time: number) => Clock.seek({ ...model, stop: undefined }, time);

export const update = (config: Config, model: Model, message: Message): Model =>
  Message.$match(message, {
    Toggle: () => {
      if (model.playing) return Clock.pause(model);
      const stop = model.time === model.stop ? undefined : model.stop;
      return Clock.play({ ...model, stop }, stop);
    },
    Seek: ({ time }) => jump(model, time),
    Hold: () => Clock.pause(model),
    Step: ({ stage }) => step(config, model, stage),
    Previous: () => step(config, model, stage(config, model) - 1),
    Next: () => step(config, model, stage(config, model) + 1),
    Repeat: () => step(config, model, stage(config, model)),
    Restart: () => Clock.play(jump(model, 0)),
    Choose: ({ path }) => {
      if (path === model.path) return model;
      if (config.preserveTime) return { ...model, path };
      const { duration } = config.tracks[path];
      const fresh: Model = {
        ...model,
        path,
        duration,
        time: model.reduced ? duration : 0,
        playing: false,
        until: duration,
        stop: undefined,
      };
      return model.playing ? Clock.play(fresh) : fresh;
    },
    Speed: ({ rate }) => ({ ...model, speed: rate }),
    Expand: () => ({ ...model, expanded: !model.expanded }),
    Collapse: () => ({ ...model, expanded: false }),
  });

/** Runs a player on the `input` Messages of its controls; returns the Model to render. */
export const run = (
  config: Config,
  path: number,
  input: Stream.Stream<Message>,
  options: Clock.RunOptions,
): Effect.Effect<SubscriptionRef.SubscriptionRef<Model>, never, Browser | Scope.Scope> =>
  Clock.run(
    init(config, path),
    input.pipe(Stream.map((message) => (model: Model) => update(config, model, message))),
    options,
  );
