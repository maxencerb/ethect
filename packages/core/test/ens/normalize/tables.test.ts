import { afterAll, assert, beforeAll, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import { vi } from "vite-plus/test";

// Reading the tables stops the page for a tenth of a second, and longer on a phone. A person who
// types a plain name does not wait for it, at any letter: the reads are counted, not timed.

let tables = 0;

/** What a field shows for a text, as `Ens.normalize` says it, in a program that just began. */
let shown: (typed: string) => string;

const DECODER = "../../../src/ens/normalize/decoder.ts";

beforeAll(async () => {
  vi.resetModules();
  vi.doMock(DECODER, async (original) => {
    const decoder = await original<typeof import("../../../src/ens/normalize/decoder.ts")>();
    const reader: typeof decoder.reader = (table) => {
      tables++;
      return decoder.reader(table);
    };
    return { ...decoder, reader };
  });
  const { Ens } = await import("../../../src/ens.ts");
  shown = (typed) =>
    Result.match(Effect.runSync(Effect.result(Ens.normalize(typed))), {
      onFailure: ({ message }) => message,
      onSuccess: (name) => name,
    });
});

// the next file is in the same worker
afterAll(() => {
  vi.doUnmock(DECODER);
  vi.resetModules();
});

const UNFINISHED =
  "Not a valid name: a part of it is missing, before or after a dot. A name reads as alice.eth";

describe("the tables of ENSIP-15", () => {
  it("are not read for a plain name, at any letter of it", () => {
    const name = "Pay.Vitalik-2.ETH";
    for (let typed = 1; typed <= name.length; typed++) {
      const text = name.slice(0, typed);
      assert.strictEqual(shown(text), text.endsWith(".") ? UNFINISHED : text.toLowerCase());
    }
    assert.strictEqual(tables, 0);
  });

  it("are not read for a name with a part missing, whatever is in the others", () => {
    for (const typed of [".", ".eth", "a..eth", "jos\u00e9.", "\ud83e\udd8a..eth"])
      assert.strictEqual(shown(typed), UNFINISHED);
    assert.strictEqual(tables, 0);
  });

  it("are read once, for the first name that needs them", () => {
    assert.strictEqual(shown("jose\u0301.eth"), "jos\u00e9.eth");
    const first = tables;
    assert.isAbove(first, 0);
    assert.strictEqual(shown("\ud83e\udd8a.eth"), "\ud83e\udd8a.eth");
    assert.strictEqual(tables, first);
  });
});
