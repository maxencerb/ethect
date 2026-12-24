import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { namehash, normalize } from "viem/ens";
import { Ens } from "../../src/ens.ts";

// What a program does with a name on its own, against viem.

describe("Ens.normalize and Ens.namehash", () => {
  it.effect("are what viem computes, for a name as it is typed", () =>
    Effect.gen(function* () {
      for (const typed of ["Alice.ETH", "alice.eth", "éÈ.xyz", "a.b.c.eth", "eth", ""]) {
        const spelled = normalize(typed);
        assert.strictEqual(yield* Ens.normalize(typed), spelled);
        // viem hashes what it is given: the name has to be normalised by hand
        assert.strictEqual(yield* Ens.namehash(typed), namehash(spelled));
      }
      assert.notStrictEqual(namehash("Alice.ETH"), yield* Ens.namehash("Alice.ETH"));
    }),
  );

  it.effect("a name that has no spelling has no node: both fail, with the reason", () =>
    Effect.gen(function* () {
      // a Cyrillic letter that looks like an a
      const lookalike = `${String.fromCodePoint(0x430)}lice.eth`;
      for (const effect of [Ens.normalize(lookalike), Ens.namehash(lookalike)]) {
        const error = yield* Effect.flip(effect);
        assert.strictEqual(error._tag, "EnsError");
        assert.strictEqual(error.reason._tag, "InvalidName");
        assert.match(error.message, /^Not a valid name: .*illegal mixture: Cyrillic/);
      }
    }),
  );
});
