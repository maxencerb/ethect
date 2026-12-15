import { assert, describe, it } from "vite-plus/test";

import {
  arc,
  between,
  clamp,
  cue,
  ease,
  eased,
  mix,
  place,
  placeCentered,
  progress,
  spring,
} from "./kit.ts";

describe("kit", () => {
  it("shapes start at 0 and end at 1, or back at 0 for an arc", () => {
    assert.deepStrictEqual([ease(0), ease(0.5), ease(1)], [0, 0.5, 1]);
    assert.deepStrictEqual([arc(0), arc(0.5)], [0, 1]);
    assert.isBelow(Math.abs(arc(1)), 1e-15);
    assert.deepStrictEqual([spring(0), spring(1), spring(2)], [0, 1, 1]);
    assert.isAbove(spring(0.4), 1);
    assert.deepStrictEqual([mix(10, 20, 0), mix(10, 20, 0.25), mix(10, 20, 1)], [10, 12.5, 20]);
  });

  it("clamps progress to the motion's window", () => {
    assert.deepStrictEqual([clamp(-1), clamp(0.3), clamp(2)], [0, 0.3, 1]);
    assert.deepStrictEqual([progress(1, 2, 4), progress(3, 2, 4), progress(9, 2, 4)], [0, 0.25, 1]);
    assert.strictEqual(eased(3)(2, 4), ease(0.25));
  });

  it("divides by the end minus the start, as computed", () => {
    // 6.45 - 5.05 is not 1.4 in floating point: the frames were tuned on the computed value.
    assert.strictEqual(between(6, 5.05, 6.45), (6 - 5.05) / (6.45 - 5.05));
    assert.notStrictEqual(between(6, 5.05, 6.45), progress(6, 5.05, 1.4));
  });

  it("holds each cue from its start until the next one", () => {
    const cues = [
      [0, "first"],
      [2.5, "second"],
      [4, "third"],
    ] as const;
    assert.deepStrictEqual(
      [0, 2.49, 2.5, 3.9, 4, 99].map((time) => cue(time, cues)),
      ["first", "first", "second", "second", "third", "third"],
    );
  });

  it("places a sprite, centered by its stylesheet or by its transform", () => {
    const sprite = { style: {} as Record<string, string> };
    place(sprite as unknown as HTMLElement, 25, 50, 2, 10);
    assert.deepStrictEqual(sprite.style, {
      left: "25%",
      top: "50%",
      transform: "rotate(10deg) scale(2)",
    });
    placeCentered(sprite as unknown as HTMLElement, 25, 50, 2, 10, -1);
    assert.strictEqual(sprite.style.transform, "translate(-50%, -50%) rotate(10deg) scale(2, -1)");
  });
});
