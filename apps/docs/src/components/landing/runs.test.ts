import { assert, describe, it } from "vite-plus/test";

import * as Runs from "./runs.ts";

const { Message } = Runs;

const apply = (messages: ReadonlyArray<Runs.Message>, model = Runs.init(0)) =>
  messages.reduce(Runs.update, model);

describe("update", () => {
  it("plays nothing until the panel is seen, then the selected tab", () => {
    assert.isUndefined(Runs.playing(Runs.init(0)));
    assert.strictEqual(Runs.playing(apply([Message.Seen()])), 0);
  });

  it("plays a tab as soon as it is chosen, seen or not", () => {
    const model = apply([Message.Select({ tab: 3 })]);
    assert.deepStrictEqual(model, { tab: 3, started: true });
    assert.strictEqual(Runs.playing(model), 3);
    // Seen later changes nothing.
    assert.strictEqual(apply([Message.Seen()], model), model);
  });

  it("does not start when the selected tab is chosen again", () => {
    const model = Runs.init(0);
    assert.strictEqual(apply([Message.Select({ tab: 0 })], model), model);
  });
});

describe("keyed", () => {
  const keys = (key: string, wrapped = false) =>
    [0, 1, 2, 3, 4].map((tab) => Runs.keyed(key, tab, 5, wrapped));

  it("moves along the tabs and wraps around", () => {
    assert.deepStrictEqual(keys("ArrowRight"), [1, 2, 3, 4, 0]);
    assert.deepStrictEqual(keys("ArrowLeft"), [4, 0, 1, 2, 3]);
    assert.deepStrictEqual(keys("Home"), [0, 0, 0, 0, 0]);
    assert.deepStrictEqual(keys("End"), [4, 4, 4, 4, 4]);
  });

  it("moves between rows only when the tabs wrap in two columns", () => {
    assert.deepStrictEqual(keys("ArrowDown"), [
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    // Rows: 0 1 / 2 3 / 4 (full width).
    assert.deepStrictEqual(keys("ArrowDown", true), [2, 3, 4, 4, 0]);
    assert.deepStrictEqual(keys("ArrowUp", true), [4, 4, 0, 1, 2]);
  });

  it("ignores other keys", () => {
    assert.isUndefined(Runs.keyed("Enter", 0, 5, true));
  });
});

describe("cue", () => {
  it("shows the last cue that started", () => {
    const starts = [0, 2.5, 5.05];
    assert.deepStrictEqual(
      [0, 2.49, 2.5, 5, 5.05, 14].map((time) => Runs.cue(starts, time)),
      [0, 0, 1, 1, 2, 2],
    );
  });
});
