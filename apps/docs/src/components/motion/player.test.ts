import { assert, describe, it } from "vite-plus/test";

import * as Clock from "./clock.ts";
import * as Player from "./player.ts";

const { Message } = Player;

// Two cases: four stages of 3 s, and two stages of 3 s.
const config: Player.Config = {
  tracks: [
    { duration: 12, starts: [0, 3, 6, 9] },
    { duration: 6, starts: [0, 3] },
  ],
  preserveTime: false,
};

type Input = Player.Message | Clock.Change<Player.Model>;

/** Applies the controls' Messages, and the clock's own changes (frames, reduced motion). */
const apply = (inputs: ReadonlyArray<Input>, model = Player.init(config, 0)) =>
  inputs.reduce(
    (model, input) =>
      typeof input === "function" ? input(model) : Player.update(config, model, input),
    model,
  );

const frame =
  (seconds: number): Clock.Change<Player.Model> =>
  (model) =>
    Clock.advance(model, seconds);

describe("update", () => {
  it("plays to the end and offers a replay", () => {
    const model = apply([Message.Toggle(), frame(5), frame(8)]);
    assert.deepStrictEqual([model.time, model.playing], [12, false]);
    const replay = apply([Message.Toggle()], model);
    assert.deepStrictEqual([replay.time, replay.playing], [0, true]);
  });

  it("plays at the chosen speed", () => {
    assert.strictEqual(apply([Message.Speed({ rate: 2 }), Message.Toggle(), frame(1.5)]).time, 3);
  });

  it("plays a stage to the next stage's start and keeps showing it", () => {
    const model = apply([Message.Step({ stage: 1 }), frame(10)]);
    assert.deepStrictEqual([model.time, model.playing, model.stop], [6, false, 6]);
    // Resting at the next stage's start still shows stage 1.
    assert.strictEqual(Player.stage(config, model), 1);
    // Play again: the stop is forgotten and the track plays on.
    const resumed = apply([Message.Toggle(), frame(1)], model);
    assert.deepStrictEqual([resumed.time, resumed.playing, resumed.stop], [7, true, undefined]);
  });

  it("steps from the stage shown", () => {
    const second = apply([Message.Step({ stage: 1 }), frame(10)]);
    assert.strictEqual(apply([Message.Next()], second).time, 6);
    assert.strictEqual(apply([Message.Previous()], second).time, 0);
    assert.strictEqual(apply([Message.Repeat()], second).time, 3);
    // No stage before the first.
    assert.deepStrictEqual(apply([Message.Previous()]), Player.init(config, 0));
  });

  it("pauses while the slider is held and jumps where it is moved", () => {
    const model = apply([Message.Toggle(), Message.Hold(), Message.Seek({ time: 7.25 })]);
    assert.deepStrictEqual([model.time, model.playing], [7.25, false]);
    assert.strictEqual(apply([Message.Seek({ time: 99 })]).time, 12);
  });

  it("restarts a playing case on its own track, from the start", () => {
    const model = apply([Message.Toggle(), frame(4), Message.Choose({ path: 1 })]);
    assert.deepStrictEqual(
      [model.path, model.time, model.playing, model.until, model.duration],
      [1, 0, true, 6, 6],
    );
  });

  it("keeps the time across cases when asked", () => {
    const keep = { ...config, preserveTime: true };
    const playing = Clock.advance(Player.update(keep, Player.init(keep, 0), Message.Toggle()), 4);
    const model = Player.update(keep, playing, Message.Choose({ path: 1 }));
    assert.deepStrictEqual([model.path, model.time, model.playing], [1, 4, true]);
  });

  it("jumps to the stage under reduced motion", () => {
    const reduced = apply([(model) => Clock.reduce(model, true)]);
    const stepped = apply([Message.Step({ stage: 2 })], reduced);
    assert.deepStrictEqual([stepped.time, stepped.playing], [9, false]);
    assert.strictEqual(Player.stage(config, stepped), 2);
  });

  it("opens and closes the dialog", () => {
    const open = apply([Message.Expand()]);
    assert.isTrue(open.expanded);
    assert.isFalse(apply([Message.Expand()], open).expanded);
    assert.isFalse(apply([Message.Collapse()], open).expanded);
  });
});
