import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { Address } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { programs } from "../harness/page.ts";

// The file of `guides/ens-lookup`, taken from the page. The lookups themselves are tested in
// `test/ens`, on answers recorded on mainnet.

interface Guide {
  readonly profile: (typed: string) => Effect.Effect<unknown, Ens.Error, Ens.Ens>;
}

const ALICE = Address.makeUnsafe("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045");
const NOBODY = Address.makeUnsafe("0x000000000000000000000000000000000000dEaD");
const AVATAR = "https://alice.example/me.png";

/** `alice.eth` points to an address that points back, and no other name points anywhere. */
const Names = Layer.succeed(Ens.Ens)({
  address: (name) => Effect.succeed(name === "alice.eth" ? Option.some(ALICE) : Option.none()),
  addressBytes: () => Effect.succeedNone,
  name: (account) => Effect.succeed(account === ALICE ? Option.some("alice.eth") : Option.none()),
  text: () => Effect.succeedNone,
  avatar: () => Effect.succeedSome(AVATAR),
  resolver: () => Effect.succeedNone,
  canWrite: () => Effect.succeed(false),
});

describe("guides/ens-lookup", () => {
  it.effect("a name and an address give one profile, and each other text what to show", () =>
    Effect.gen(function* () {
      const { profile } = yield* programs<Guide>("guides/ens-lookup", ["profile.ts"]);
      const alice = { address: ALICE, label: "alice.eth", avatar: AVATAR };
      assert.deepStrictEqual(yield* profile("alice.eth"), alice);
      assert.deepStrictEqual(yield* profile("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"), alice);
      assert.deepStrictEqual(yield* profile(NOBODY), {
        address: NOBODY,
        label: "0x000000000000000000000000000000000000dEaD",
      });
      assert.strictEqual(yield* profile("nobody.eth"), "This name has no address");
      const mistyped = yield* Effect.flip(profile("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA9604"));
      assert.strictEqual(mistyped.reason._tag, "InvalidName");
    }).pipe(Effect.provide(Names)),
  );
});
