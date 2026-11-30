import { assert, describe, it } from "@effect/vitest";
import { Result } from "effect";
import { read } from "../../../scripts/ens-data.ts";
import { nfc, nfd } from "../../../src/ens/normalize/forms.ts";
import { normalize } from "../../../src/ens/normalize/normalize.ts";
import { codePointsOf } from "../../../src/ens/normalize/text.ts";
import { agrees } from "./reference.ts";

/** A vector of the ENSIP-15 validation set: a name, and what it normalises to or that it does not. */
interface Vector {
  readonly name: string;
  /** The normalised form, when it is not the name itself. */
  readonly norm?: string;
  /** The name must be refused. */
  readonly error?: boolean;
}

// the first entry of the file is not a test: it says what the others were validated with
const vectors = read<ReadonlyArray<Vector>>("tests.json").slice(1);

describe("the validation set of ENSIP-15", () => {
  it("has the vectors of the version the tables are from", () => {
    assert.strictEqual(vectors.length, 38_613);
    assert.strictEqual(vectors.filter(({ error }) => error).length, 17_147);
  });

  it("every valid name normalises to what the set says", () => {
    const valid = vectors.filter(({ error }) => !error);
    const wrong = valid.filter(
      ({ name, norm }) => Result.getOrUndefined(normalize(name)) !== (norm ?? name),
    );
    assert.strictEqual(valid.length, 21_466);
    assert.deepStrictEqual(wrong, []);
  });

  it("every invalid name is refused, for the reason the reference gives", () => {
    const invalid = vectors.filter(({ error }) => error);
    const wrong = invalid.filter(({ name }) => Result.isSuccess(normalize(name)) || !agrees(name));
    assert.deepStrictEqual(wrong, []);
  });
});

/** The Unicode normalisation tests the specification comes with: a text, its NFD and its NFC. */
const formTests = Object.entries(
  read<{ readonly [group: string]: ReadonlyArray<readonly [string, string, string]> }>(
    "nf-tests.json",
  ),
);

describe("the Unicode normalisation forms", () => {
  it.each(formTests)("%s", (_, cases) => {
    const wrong = cases.filter(([text, decomposed, composed]) => {
      const input = codePointsOf(text);
      return (
        String.fromCodePoint(...nfd(input)) !== decomposed ||
        String.fromCodePoint(...nfc(input)) !== composed
      );
    });
    assert.isAbove(cases.length, 0);
    assert.deepStrictEqual(wrong, []);
  });

  it("covers every test of the specification's file", () => {
    assert.strictEqual(formTests.flatMap(([, cases]) => cases).length, 20_034);
  });
});
