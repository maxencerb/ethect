/**
 * The player of the Under the hood traces, as a Model, the Messages that change it, and a pure
 * `update`. The DOM is not here: `playback.ts` turns events into Messages and renders the Model.
 *
 * A player holds one track per case (the paths of a trace, the sizes of the portfolio). Each
 * track has a duration and the start time of each stage. Stepping to a stage plays it to the
 * next stage's start and stops there (`stop`), showing the stage's last frame rather than the
 * first of the next one.
 */
import { Data, Effect, Scope, Stream, SubscriptionRef } from "effect";

import { Browser } from "../../client/browser.ts";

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

export interface Model {
  /** The track shown. */
  readonly path: number;
  readonly time: number;
  readonly playing: boolean;
  /** Where playing stops. */
  readonly until: number;
  /** The end of the stage stepped to, while the player stops there. */
  readonly stop: number | undefined;
  readonly speed: number;
  /** Reduced motion: the player jumps instead of playing. */
  readonly reduced: boolean;
  /** Shown in the full-screen dialog. */
  readonly expanded: boolean;
}

export type Message = Data.TaggedEnum<{
  /** An animation frame, `seconds` after the previous one. */
  Frame: { readonly seconds: number };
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
  ReducedMotion: { readonly reduced: boolean };
  /** The expand button: open or close the dialog. */
  Expand: {};
  /** The dialog was closed (Escape, or the close button). */
  Collapse: {};
}>;
export const Message = Data.taggedEnum<Message>();

export const init = (config: Config, path: number): Model => ({
  path,
  time: 0,
  playing: false,
  until: config.tracks[path].duration,
  stop: undefined,
  speed: 1,
  reduced: false,
  expanded: false,
});

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

const duration = (config: Config, model: Model) => config.tracks[model.path].duration;

/** The time drawn: just before `stop` while the player rests there, so the stage stays shown. */
export const frame = (config: Config, model: Model) =>
  model.time === model.stop && model.time < duration(config, model)
    ? model.time - 0.001
    : model.time;

/** The stage the drawn time is in. */
export const stage = (config: Config, model: Model) =>
  config.tracks[model.path].starts.findLastIndex((start) => start <= frame(config, model));

const seek = (config: Config, model: Model, time: number): Model => ({
  ...model,
  playing: false,
  time: clamp(time, 0, duration(config, model)),
});

const play = (config: Config, model: Model, until = duration(config, model)): Model => {
  const boundary = Math.min(duration(config, model), until);
  if (model.reduced) return seek(config, { ...model, until: boundary }, boundary);
  return {
    ...model,
    until: boundary,
    time: model.time >= boundary ? 0 : model.time,
    playing: true,
  };
};

const step = (config: Config, model: Model, index: number): Model => {
  const { starts } = config.tracks[model.path];
  if (index < 0 || index >= starts.length) return model;
  const stop = starts[index + 1] ?? duration(config, model);
  return play(config, seek(config, { ...model, stop }, starts[index]), stop);
};

const jump = (config: Config, model: Model, time: number) =>
  seek(config, { ...model, stop: undefined }, time);

export const update = (config: Config, model: Model, message: Message): Model =>
  Message.$match(message, {
    Frame: ({ seconds }) => {
      if (!model.playing) return model;
      const time = Math.min(model.until, model.time + seconds * model.speed);
      return { ...model, time, playing: time < model.until };
    },
    Toggle: () => {
      if (model.playing) return seek(config, model, model.time);
      const stop = model.time === model.stop ? undefined : model.stop;
      return play(config, { ...model, stop }, stop);
    },
    Seek: ({ time }) => jump(config, model, time),
    Hold: () => seek(config, model, model.time),
    Step: ({ stage }) => step(config, model, stage),
    Previous: () => step(config, model, stage(config, model) - 1),
    Next: () => step(config, model, stage(config, model) + 1),
    Repeat: () => step(config, model, stage(config, model)),
    Restart: () => play(config, jump(config, model, 0)),
    Choose: ({ path }) => {
      if (path === model.path) return model;
      if (config.preserveTime) return { ...model, path };
      const fresh: Model = {
        ...model,
        path,
        time: model.reduced ? config.tracks[path].duration : 0,
        playing: false,
        until: config.tracks[path].duration,
        stop: undefined,
      };
      return model.playing ? play(config, fresh) : fresh;
    },
    Speed: ({ rate }) => ({ ...model, speed: rate }),
    ReducedMotion: ({ reduced }) => {
      const next = { ...model, reduced };
      return reduced ? seek(config, next, duration(config, next)) : next;
    },
    Expand: () => ({ ...model, expanded: !model.expanded }),
    Collapse: () => ({ ...model, expanded: false }),
  });

/**
 * Runs a player: applies the `input` Messages, the reduced-motion setting and, while it plays
 * where it can be seen, one Frame per animation frame. Returns the Model, which the caller
 * renders. `running` is told when frames start and stop.
 */
export const run = (
  config: Config,
  path: number,
  input: Stream.Stream<Message>,
  options: { readonly seen: Element; readonly running: (running: boolean) => void },
): Effect.Effect<SubscriptionRef.SubscriptionRef<Model>, never, Browser | Scope.Scope> =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const model = yield* SubscriptionRef.make(init(config, path));
    const playing = SubscriptionRef.changes(model).pipe(
      Stream.map((model) => model.playing),
      Stream.changes,
    );
    const frames = Stream.zipLatestAll(
      playing,
      browser.onScreen(options.seen),
      browser.pageVisible,
    ).pipe(
      Stream.map((conditions) => conditions.every(Boolean)),
      Stream.changes,
      Stream.tap((running) => Effect.sync(() => options.running(running))),
      Stream.switchMap((running) => (running ? browser.frames : Stream.empty)),
      Stream.map((seconds) => Message.Frame({ seconds })),
    );
    const reduced = browser.reducedMotion.pipe(
      Stream.map((reduced) => Message.ReducedMotion({ reduced })),
    );
    yield* Stream.mergeAll([input, reduced, frames], { concurrency: "unbounded" }).pipe(
      Stream.runForEach((message) =>
        SubscriptionRef.update(model, (model) => update(config, model, message)),
      ),
      Effect.forkScoped,
    );
    return model;
  });
