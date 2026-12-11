import { assert, describe, it } from "@effect/vitest";
import { codePointsOf } from "../../../src/ens/normalize/text.ts";

/** Text from its UTF-16 code units, so that no half of a pair hides in the source. */
const units = (...codes: ReadonlyArray<number>) => String.fromCharCode(...codes);

describe("codePointsOf", () => {
  it("reads a pair as one code point, and half of one alone as itself", () => {
    // U+1F4A9 as its pair, a first half alone, a second half alone, then the two halves the wrong way round
    const text = `a${units(0xd83d, 0xdca9)}${units(0xd83d)}b${units(0xdca9)}${units(0xdca9, 0xd83d)}`;
    assert.deepStrictEqual(
      codePointsOf(text),
      [0x61, 0x1f4a9, 0xd83d, 0x62, 0xdca9, 0xdca9, 0xd83d],
    );
    // what the string iterator gives
    assert.deepStrictEqual(
      codePointsOf(text),
      Array.from(text, (character) => character.codePointAt(0)!),
    );
    assert.deepStrictEqual(codePointsOf(""), []);
  });
});
