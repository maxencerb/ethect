import { assert, describe, it } from "@effect/vitest";
import { ens_emoji, nfc as referenceNfc, nfd as referenceNfd } from "@adraffy/ens-normalize";
import { read } from "../../../scripts/ens-data.ts";
import { nfc, nfd } from "../../../src/ens/normalize/forms.ts";
import { cases } from "../../harness/night.ts";
import { agrees } from "./reference.ts";

// Names nobody wrote, against the reference implementation: the same normal form, or the same
// reason. `@adraffy/ens-normalize` is a dev dependency for this only.
//
// By day a few of them, beside the 38,613 names of the validation set (`vectors.test.ts`).

/** A generator of numbers that gives the same ones on every run (mulberry32). */
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

interface Spec {
  readonly emoji: ReadonlyArray<ReadonlyArray<number>>;
  readonly ignored: ReadonlyArray<number>;
  readonly mapped: ReadonlyArray<readonly [number, ReadonlyArray<number>]>;
  readonly cm: ReadonlyArray<number>;
  readonly wholes: ReadonlyArray<{ valid: ReadonlyArray<number>; confused: ReadonlyArray<number> }>;
  readonly groups: ReadonlyArray<{
    primary: ReadonlyArray<number>;
    secondary: ReadonlyArray<number>;
  }>;
}

const spec = read<Spec>("spec.json");

/** What a generated name is made of: each a way to pick the next code points. */
const pieces = (random: () => number): ReadonlyArray<() => ReadonlyArray<number>> => {
  // an empty list gives a letter: every piece gives code points
  const pick = <A>(from: ReadonlyArray<A>): A =>
    from[Math.floor(random() * from.length)] ?? (0x61 as A);
  const group = () => pick(spec.groups);
  // a name mostly stays in one script: that is where the rules for marks and confusables apply
  let script = group();
  return [
    () => [pick(script.primary)],
    () => [pick(script.primary)],
    () => [pick(script.primary)],
    () => [pick(script.secondary.length > 0 ? script.secondary : script.primary)],
    () => ((script = group()), [pick(script.primary)]),
    () => [0x61 + Math.floor(random() * 26)],
    () => [0x41 + Math.floor(random() * 26)],
    () => [
      pick([0x2d, 0x5f, 0x2e, 0x2e, 0x27, 0x2019, 0x2044, 0x30fb, 0x200d, 0x200c, 0xfe0f, 0x24]),
    ],
    () => [pick(spec.cm)],
    () => [pick(spec.cm), pick(spec.cm)],
    () => [pick(spec.ignored)],
    () => [pick(spec.mapped)[0]],
    () => [...pick(spec.emoji)],
    () => pick(spec.emoji).filter((codePoint) => codePoint !== 0xfe0f),
    () => pick(spec.emoji).slice(0, -1),
    () => [pick(pick(spec.wholes).confused)],
    () => [pick(pick(spec.wholes).valid)],
    () => [Math.floor(random() * 0x110000)],
  ];
};

describe("names nobody wrote", () => {
  it("generated names: the same answer as the reference", () => {
    const random = seeded(15);
    const wrong: Array<ReadonlyArray<string>> = [];
    for (let count = 0; count < cases({ day: 2_000, night: 50_000 }); count++) {
      const from = pieces(random);
      const length = 1 + Math.floor(random() * 12);
      const codePoints = Array.from({ length }, () => from[Math.floor(random() * from.length)]!());
      const name = String.fromCodePoint(...codePoints.flat());
      if (!agrees(name)) wrong.push(codePoints.flat().map((codePoint) => codePoint.toString(16)));
    }
    assert.deepStrictEqual(wrong, []);
  });

  // Most names are written with these, and are read without the tables.
  it("every short name of plain characters: the same answer as the reference", () => {
    const letters = ["a", "Z", "0", "-", "."];
    let names = [""];
    const wrong: Array<string> = [];
    for (let length = 1; length <= 6; length++) {
      names = names.flatMap((name) => letters.map((letter) => name + letter));
      wrong.push(...names.filter((name) => !agrees(name)));
    }
    for (let code = 0; code < 0x80; code++) {
      const character = String.fromCharCode(code);
      const around = [character, `a${character}`, `${character}b`, `a.b${character}c.eth`];
      wrong.push(...around.filter((name) => !agrees(name)));
    }
    assert.deepStrictEqual(wrong, []);
  });

  // At night 2.2 million names through both: eight seconds on a laptop. By day one code point in
  // 97, a prime, so that no script or block is always missed the same way.
  it(
    "code points, alone and between two letters: the same answer as the reference",
    { timeout: 120_000 },
    () => {
      const step = cases({ day: 97, night: 1 });
      const wrong: Array<string> = [];
      for (let codePoint = 0; codePoint < 0x110000; codePoint += step) {
        const character = String.fromCodePoint(codePoint);
        for (const name of [character, `a${character}b`]) {
          if (!agrees(name)) wrong.push(codePoint.toString(16));
        }
      }
      assert.deepStrictEqual(wrong, []);
    },
  );

  it("every emoji, as it is and without its selectors: the same answer as the reference", () => {
    const emoji = ens_emoji();
    const wrong = emoji.flatMap((sequence) =>
      [sequence, sequence.filter((codePoint) => codePoint !== 0xfe0f)]
        .map((codePoints) => String.fromCodePoint(...codePoints))
        .filter((name) => !agrees(name)),
    );
    assert.isAbove(emoji.length, 3000);
    assert.deepStrictEqual(wrong, []);
  });

  it("generated texts: the same forms as the reference", () => {
    const random = seeded(17);
    const from = pieces(random);
    const wrong: Array<ReadonlyArray<number>> = [];
    for (let count = 0; count < cases({ day: 1_000, night: 10_000 }); count++) {
      const length = 1 + Math.floor(random() * 20);
      const text = Array.from({ length }, () => from[Math.floor(random() * from.length)]!()).flat();
      const same =
        nfc(text).join() === referenceNfc(text).join() &&
        nfd(text).join() === referenceNfd(text).join();
      if (!same) wrong.push(text);
    }
    assert.deepStrictEqual(wrong, []);
  });
});
