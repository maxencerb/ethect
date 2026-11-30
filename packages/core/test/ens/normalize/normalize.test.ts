import { assert, describe, it } from "@effect/vitest";
import { Result } from "effect";
import { normalize } from "../../../src/ens/normalize/normalize.ts";

const normal = (name: string) => Result.getOrThrow(normalize(name));
const reason = (name: string) => Result.getOrThrow(Result.flip(normalize(name)));

/** The mark a message puts after a quote, so that what follows reads left to right. */
const LTR = "\u200e";

describe("normalize", () => {
  it("gives the one spelling of a name", () => {
    assert.strictEqual(normal("Vitalik.ETH"), "vitalik.eth");
    assert.strictEqual(normal("vitalik.eth"), "vitalik.eth");
    // a cyclist, a joiner, the male sign and the selector that asks for an emoji: the selector goes
    assert.strictEqual(
      normal("RaFFY\ud83d\udeb4\u200d\u2642\ufe0f.eTh"),
      "raffy\ud83d\udeb4\u200d\u2642.eth",
    );
    // a soft hyphen is ignored, a Roman numeral is mapped to its letters
    assert.strictEqual(normal("a\u00adb.eth"), "ab.eth");
    assert.strictEqual(normal("\u2167.eth"), "viii.eth");
    // the empty name is the root
    assert.strictEqual(normal(""), "");
  });

  it("composes what is written decomposed, without the runtime's tables", () => {
    // e and an acute accent
    assert.strictEqual(normal("e\u0301.eth"), "\u00e9.eth");
    // three Hangul jamo, which compose by arithmetic
    assert.strictEqual(normal("\u1112\u1161\u11ab.eth"), "\ud55c.eth");
  });

  it("refuses a name made to look like another, and says why", () => {
    // the Cyrillic letters that look like `ape`
    assert.strictEqual(
      reason("\u0430\u0440\u0435.eth"),
      `Invalid label "\u0430\u0440\u0435"${LTR}: whole-script confusable: Cyrillic/Latin`,
    );
    // one Cyrillic letter among Latin ones
    assert.strictEqual(
      reason("vit\u0430lik.eth"),
      `Invalid label "vit\u0430lik"${LTR}: illegal mixture: Latin + Cyrillic "\u0430"${LTR} {430}`,
    );
  });

  it("names the label that is wrong, unless it is the only one", () => {
    assert.strictEqual(reason("a_b"), "underscore allowed only at start");
    assert.strictEqual(
      reason("a_b.eth"),
      `Invalid label "a_b"${LTR}: underscore allowed only at start`,
    );
    assert.strictEqual(reason("a..eth"), `Invalid label ""${LTR}: empty label`);
    assert.strictEqual(reason("."), `Invalid label ""${LTR}: empty label`);
    assert.strictEqual(
      reason("ab--cd.eth"),
      `Invalid label "ab--cd"${LTR}: invalid label extension: "ab--"`,
    );
    assert.strictEqual(
      reason("\u2019a.eth"),
      `Invalid label "\u2019a"${LTR}: illegal placement: leading apostrophe`,
    );
  });

  it("writes what does not print as its code point", () => {
    // a zero-width joiner outside an emoji
    assert.strictEqual(reason("\u200d"), "disallowed character: {200D}");
    assert.strictEqual(
      reason("a\u200db.eth"),
      `Invalid label "a{200D}b"${LTR}: disallowed character: {200D}`,
    );
    // half of a surrogate pair is a code point no script has: the reference prints it, so it is printed
    assert.strictEqual(reason("\ud83d"), `disallowed character: "\ud83d"${LTR} {D83D}`);
  });

  it("never throws, whatever it is given", () => {
    const long = "a".repeat(200_000);
    assert.strictEqual(normal(long), long);
    // fifty thousand accents, half surrogates, and stops
    assert.isTrue(Result.isFailure(normalize("\u0300".repeat(50_000))));
    assert.isTrue(Result.isFailure(normalize("\ud83d\ud83d\ude00".repeat(10_000))));
    assert.isTrue(Result.isFailure(normalize(".".repeat(10_000))));
  });
});
