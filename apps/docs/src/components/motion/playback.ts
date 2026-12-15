/**
 * The DOM side of a player (`Playback.astro`): reads the tracks from the markup, turns the
 * controls' events into Messages for `player.ts`, and renders each Model it gets back.
 *
 * Rendering is a function of the Model alone: every attribute it writes is set from the Model on
 * every render (and skipped when unchanged), so switching a case is the same render as a frame.
 */
import { Effect, Predicate, Scope, Stream, SubscriptionRef } from "effect";

import type { Browser } from "../../client/browser.ts";
import { attribute, events, flag, style, text } from "../../client/dom.ts";
import { define } from "../../client/element.ts";
import * as Player from "./player.ts";

export const timestamp = (time: number) =>
  `${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, "0")}`;

/** Draws the illustration of `path` at `time`. */
export type Draw = (path: number, time: number) => void;

/** Builds the illustration of a player; what it loads or listens to lives in the Scope. */
export type Scene = (host: HTMLElement) => Effect.Effect<Draw, never, Browser | Scope.Scope>;

/** The elements of a player, found once. */
function query(host: HTMLElement) {
  const find = <E extends Element = HTMLElement>(selector: string, root: ParentNode = host) =>
    root.querySelector<E>(selector)!;
  const all = <E extends Element = HTMLElement>(selector: string, root: ParentNode = host) => [
    ...root.querySelectorAll<E>(selector),
  ];
  const player = find(".player");
  const controls = find(":scope > .controls", player);
  const tracks = all(":scope > .tracks .steps", player).map((group, path) => ({
    group,
    stages: all<HTMLButtonElement>("button", group).map((button) => ({
      button,
      name: button.querySelector("span")!.textContent,
      start: Number(button.dataset.start),
    })),
    captions: all(`:scope > .caption > [data-path="${path}"]`, player),
    duration: Number(group.dataset.length),
  }));
  return {
    inline: find(".inline-player"),
    player,
    dialog: find<HTMLDialogElement>("dialog"),
    expand: find("[data-expand]", controls),
    toggle: find("[data-play]", controls),
    previous: find("[data-previous]", controls),
    next: find("[data-next]", controls),
    seek: find<HTMLInputElement>("input", controls),
    rate: find<HTMLSelectElement>("select", controls),
    rail: find(".rail", controls),
    ticks: all(".rail > span", controls),
    elapsed: find("[data-time]", controls),
    total: find("[data-duration]", controls),
    choices: all(":scope > .choices [data-case]", player),
    summaries: all(".summaries p", player),
    tracks,
    initial: tracks.findIndex(({ group }) => group.getAttribute("aria-hidden") === "false"),
  };
}

type Elements = ReturnType<typeof query>;

/** The Message a click inside the player stands for, if any. */
function clicked(ui: Elements, target: EventTarget | null): Player.Message | undefined {
  const button = target instanceof Element ? target.closest("button") : null;
  if (!button || !ui.player.contains(button)) return;
  const data = button.dataset;
  if (data.case !== undefined) return Player.Message.Choose({ path: Number(data.case) });
  if (data.stage !== undefined) return Player.Message.Step({ stage: Number(data.stage) });
  if (data.play !== undefined) return Player.Message.Toggle();
  if (data.previous !== undefined) return Player.Message.Previous();
  if (data.next !== undefined) return Player.Message.Next();
  if (data.repeat !== undefined) return Player.Message.Repeat();
  if (data.restart !== undefined) return Player.Message.Restart();
  if (data.expand !== undefined) return Player.Message.Expand();
}

/** The Messages of the player's controls. */
const input = (ui: Elements): Stream.Stream<Player.Message> =>
  Stream.mergeAll(
    [
      events(ui.player, "click").pipe(
        Stream.map((event) => clicked(ui, event.target)),
        Stream.filter(Predicate.isNotUndefined),
      ),
      events(ui.seek, "pointerdown").pipe(Stream.map(() => Player.Message.Hold())),
      events(ui.seek, "input").pipe(
        Stream.map(() => Player.Message.Seek({ time: ui.seek.valueAsNumber })),
      ),
      events(ui.rate, "change").pipe(
        Stream.map(() => Player.Message.Speed({ rate: Number(ui.rate.value) })),
      ),
      events(ui.dialog, "close").pipe(Stream.map(() => Player.Message.Collapse())),
    ],
    { concurrency: "unbounded" },
  );

function render(ui: Elements, config: Player.Config, draw: Draw, model: Player.Model) {
  const { path, time, playing } = model;
  const track = ui.tracks[path];
  const frame = Player.frame(config, model);
  const current = Player.stage(config, model);
  draw(path, frame);

  ui.tracks.forEach(({ group, stages, captions }, index) => {
    attribute(group, "aria-hidden", String(index !== path));
    stages.forEach(({ button }, stage) => {
      const shown = index === path && stage === current;
      attribute(button, "aria-pressed", String(shown));
      attribute(captions[stage], "aria-hidden", String(!shown));
    });
  });
  ui.choices.forEach((choice, index) => attribute(choice, "aria-pressed", String(index === path)));
  ui.ticks.forEach((tick, index) => flag(tick, "hidden", index !== path));
  ui.summaries.forEach((summary, index) =>
    attribute(summary, "aria-hidden", String(index !== path)),
  );
  attribute(ui.previous, "aria-disabled", String(current === 0));
  attribute(ui.next, "aria-disabled", String(current === track.stages.length - 1));

  const action = playing ? "Pause" : time === track.duration ? "Replay" : "Play";
  attribute(ui.toggle, "data-play", action);
  attribute(ui.toggle, "aria-label", action);
  attribute(ui.toggle, "title", action);

  text(ui.elapsed, timestamp(time));
  text(ui.total, timestamp(track.duration));
  style(ui.rail, "--progress", `${(time / track.duration) * 100}%`);
  const position = Math.floor(time * 10) / 10;
  attribute(ui.seek, "max", String(track.duration));
  if (ui.seek.valueAsNumber !== position) ui.seek.valueAsNumber = position;
  const valuetext = `${track.stages[current].name}, ${position} of ${track.duration} seconds`;
  attribute(ui.seek, "aria-valuetext", valuetext);

  renderExpanded(ui, model.expanded);
}

/** Moves the player into the dialog and back, when the Model and the page disagree. */
function renderExpanded(ui: Elements, expanded: boolean) {
  if (expanded === (ui.player.parentElement === ui.dialog)) return;
  if (expanded) {
    ui.inline.style.height = `${ui.player.offsetHeight}px`;
    ui.dialog.append(ui.player);
    ui.dialog.showModal();
  } else {
    if (ui.dialog.open) ui.dialog.close();
    ui.inline.append(ui.player);
    ui.inline.style.removeProperty("height");
  }
  const label = expanded ? "Close player" : "Expand player";
  ui.expand.setAttribute("aria-label", label);
  ui.expand.title = label;
  ui.expand.focus({ preventScroll: !expanded });
}

/**
 * Defines the player element `name`, which draws its illustration with `scene`.
 * `preserveTime` keeps the time when the case changes.
 */
export function definePlayer(name: string, scene: Scene, preserveTime = false) {
  define(name, (host) =>
    Effect.gen(function* () {
      const ui = query(host);
      const config: Player.Config = {
        tracks: ui.tracks.map(({ duration, stages }) => ({
          duration,
          starts: stages.map(({ start }) => start),
        })),
        preserveTime,
      };
      const draw = yield* scene(host);
      const model = yield* Player.run(config, ui.initial, input(ui), {
        seen: ui.player,
        running: (running) => flag(ui.player, "data-peak-playing", running),
      });
      yield* SubscriptionRef.changes(model).pipe(
        Stream.runForEach((model) => Effect.sync(() => render(ui, config, draw, model))),
        Effect.forkScoped,
      );
    }),
  );
}
