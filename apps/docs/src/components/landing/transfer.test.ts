import { assert, describe, it } from "vite-plus/test";

import * as Clock from "../motion/clock.ts";
import * as Transfer from "./transfer.ts";

describe("frame", () => {
  it("starts on the first step, with every bar empty", () => {
    const frame = Transfer.frame(0);
    assert.deepStrictEqual(
      [frame.phase, frame.name, frame.status, frame.landed],
      [0, "Prepare", "Encoding transfer…", false],
    );
    assert.deepStrictEqual(frame.fills, [0, 0, 0, 0]);
  });

  it("fills the running step's bar up to the next step's start", () => {
    // Sign runs from 1.15 to 2.2 s: a quarter of the way through.
    const frame = Transfer.frame(1.15 + 1.05 / 4);
    assert.deepStrictEqual([frame.phase, frame.name], [1, "Sign"]);
    assert.strictEqual(frame.fills[0], 100);
    assert.closeTo(frame.fills[1], 25, 1e-9);
    assert.deepStrictEqual(frame.fills.slice(2), [0, 0]);
  });

  it("fills the last bar up to the receipt", () => {
    const frame = Transfer.frame((3.25 + Transfer.receipt) / 2);
    assert.deepStrictEqual([frame.name, frame.status], ["Receipt", "Waiting for a block…"]);
    assert.closeTo(frame.fills[3], 50, 1e-9);
  });

  it("lands when the receipt is back, and holds there to the end", () => {
    for (const time of [Transfer.receipt, Transfer.duration]) {
      const frame = Transfer.frame(time);
      assert.deepStrictEqual(
        [frame.phase, frame.name, frame.status, frame.landed],
        [4, "Done", Transfer.done, true],
      );
      assert.deepStrictEqual(frame.fills, [100, 100, 100, 100]);
    }
  });

  it("shows the landed transfer under reduced motion, and on Replay", () => {
    const reduced = Clock.reduce(Clock.play(Clock.make(Transfer.duration)), true);
    assert.isTrue(Transfer.frame(reduced.time).landed);
    assert.isTrue(Transfer.frame(Clock.restart(reduced).time).landed);
  });

  it("plays the transfer once, then Replay plays it again from the first step", () => {
    const ended = Clock.advance(Clock.play(Clock.make(Transfer.duration)), 10);
    assert.deepStrictEqual([ended.time, ended.playing], [Transfer.duration, false]);
    const replay = Clock.restart(ended);
    assert.deepStrictEqual([Transfer.frame(replay.time).name, replay.playing], ["Prepare", true]);
  });
});
