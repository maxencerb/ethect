import { assert, describe, it } from "@effect/vitest";
import { unended } from "../../src/internal/quoted.ts";

describe("the words of a failure, to go on after them", () => {
  it.each([
    ["User denied it.", "User denied it"],
    ["busy...\n ", "busy"],
    ["a. b", "a. b"],
    ["...", ""],
    ["", ""],
  ])("are without what ends them: %j", (said, words) => {
    assert.strictEqual(unended(said), words);
  });

  it("are read once, however many periods are in them", () => {
    const said = `${".".repeat(200_000)}x`;
    const started = performance.now();
    assert.strictEqual(unended(said), said);
    // well under a millisecond, where trying each period anew takes many seconds
    assert.isBelow(performance.now() - started, 1000);
  });
});
