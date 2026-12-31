import { assert, describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { Address, Eip1193, type Hex, Tx } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { MockProvider, TestEns, TestSigner } from "../../src/testing.ts";

const [alice, bob] = TestSigner.accounts;
const BASE = Address.makeUnsafe("0x00000000000000000000000000000000000ba5e0");
const SCRIPT = "0x0014751e76e8199196d454941c45d1b3a323f1433bd6";
const AVATAR = "https://alice.example/me.png";
const silent = new Ens.Error({ reason: { _tag: "Gateway" }, message: "No answer" });

const Names = TestEns.layer({
  "Alice.eth": {
    address: alice,
    chainId: { 8453: BASE },
    coinType: { 0: SCRIPT },
    text: { url: "https://alice.example", avatar: AVATAR, empty: "" },
    manager: alice,
  },
  "also-alice.eth": { address: alice },
  "ipfs.eth": { text: { avatar: "ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWPbdG" } },
  "slow.eth": silent,
});

const none = Option.none();
const some = Option.some;

/** What a table that cannot be made fails with. */
const refusal = (table: Parameters<typeof TestEns.layer>[0]) =>
  Effect.flip(Effect.provide(Ens.address("alice.eth"), TestEns.layer(table)));

describe("TestEns", () => {
  it.effect("answers each lookup with what the table says, and none for the rest", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* Ens.address("alice.ETH"), some(alice));
      assert.deepStrictEqual(yield* Ens.address("alice.eth", { chainId: 1 }), some(alice));
      assert.deepStrictEqual(yield* Ens.address("alice.eth", { chainId: 8453 }), some(BASE));
      assert.deepStrictEqual(yield* Ens.address("alice.eth", { chainId: 10 }), none);
      assert.deepStrictEqual(
        yield* Ens.address("alice.eth", { coinType: 0n }),
        some<Hex.Hex>(SCRIPT),
      );
      assert.deepStrictEqual(yield* Ens.address("alice.eth", { coinType: 501n }), none);
      assert.deepStrictEqual(yield* Ens.address("ipfs.eth"), none);
      assert.deepStrictEqual(yield* Ens.address("nobody.eth"), none);
      assert.deepStrictEqual(yield* Ens.text("alice.eth", "url"), some("https://alice.example"));
      assert.deepStrictEqual(yield* Ens.text("alice.eth", "empty"), none);
      // what every object has is no record
      assert.deepStrictEqual(yield* Ens.text("alice.eth", "constructor"), none);
      assert.deepStrictEqual(yield* Ens.avatar("alice.eth"), some(AVATAR));
      assert.deepStrictEqual(
        yield* Ens.avatar("ipfs.eth"),
        some("https://ipfs.io/ipfs/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWPbdG"),
      );
      assert.deepStrictEqual(yield* Ens.avatar("also-alice.eth"), none);
    }).pipe(Effect.provide(Names)),
  );

  it.effect("the first name of an address is its primary name, on each chain", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* Ens.name(alice), some("alice.eth"));
      assert.deepStrictEqual(yield* Ens.name(BASE, { chainId: 8453 }), some("alice.eth"));
      assert.deepStrictEqual(yield* Ens.name(BASE), none);
      assert.deepStrictEqual(yield* Ens.name(bob), none);
      const account = some({ address: alice, name: "alice.eth" });
      assert.deepStrictEqual(yield* Ens.lookup("Alice.eth"), account);
      assert.deepStrictEqual(yield* Ens.lookup(alice), account);
      assert.deepStrictEqual(yield* Ens.lookup(bob), some({ address: bob }));
    }).pipe(Effect.provide(Names)),
  );

  it.effect("an error in place of an entry is what each lookup of the name fails with", () =>
    Effect.gen(function* () {
      const lookups: ReadonlyArray<Effect.Effect<unknown, unknown, Ens.Ens>> = [
        Ens.address("slow.eth"),
        Ens.address("slow.eth", { coinType: 0n }),
        Ens.text("slow.eth", "url"),
        Ens.avatar("slow.eth"),
        Ens.lookup("slow.eth"),
        Ens.resolver("slow.eth"),
        Ens.records("slow.eth"),
        Ens.canWrite("slow.eth", alice),
      ];
      for (const lookup of lookups) assert.strictEqual(yield* Effect.flip(lookup), silent);
      // what is refused before anybody is asked is refused here too
      const typed = yield* Effect.flip(Ens.address("a b.eth"));
      assert.strictEqual(typed.reason._tag, "InvalidName");
    }).pipe(Effect.provide(Names)),
  );

  it.effect("a page that writes is tested with no node: who may, and what is sent", () => {
    const node = MockProvider.make(MockProvider.node());
    return Effect.gen(function* () {
      assert.isTrue(yield* Ens.canWrite("alice.eth", alice));
      assert.isFalse(yield* Ens.canWrite("alice.eth", bob));
      assert.isFalse(yield* Ens.canWrite("also-alice.eth", alice));
      assert.isFalse(yield* Ens.canWrite("nobody.eth", alice));
      assert.deepStrictEqual(yield* Ens.resolver("nobody.eth"), none);
      const unknown = yield* Effect.flip(Ens.records("nobody.eth"));
      assert.strictEqual(
        unknown.message,
        "nobody.eth has no resolver: it has to be given one first",
      );

      const records = yield* Ens.records("alice.eth");
      const other = yield* Ens.records("also-alice.eth");
      assert.notStrictEqual(records.resolver, other.resolver);
      assert.deepStrictEqual(
        yield* Ens.resolver("alice.eth"),
        some<Ens.Resolver>({ address: records.resolver, takes: "node", multicall: true }),
      );
      const calls = records.set({ address: bob, text: { url: "https://bob.example" } });
      const [receipt] = yield* Tx.send(calls);
      assert.lengthOf(calls, 1);
      assert.strictEqual(receipt?.to, records.resolver);
      // the table is what the test wrote
      assert.deepStrictEqual(yield* Ens.address("alice.eth"), some(alice));
    }).pipe(Effect.provide([Names, TestSigner.layer({ unattended: true }), Eip1193.layer(node)]));
  });

  it.effect("what cannot be in the table is refused when it is made, with the name", () =>
    Effect.gen(function* () {
      const cases: ReadonlyArray<
        readonly [Parameters<typeof TestEns.layer>[0], Ens.Error["reason"]["_tag"], RegExp]
      > = [
        [{ "a b.eth": {} }, "InvalidName", /at a b\.eth: Not a valid name/],
        [{ "a.eth": {}, "A.eth": {} }, "InvalidName", /at A\.eth: a\.eth is in the table twice/],
        [{ "a.eth": { chainId: { 1: alice } } }, "Resolver", /at a\.eth: .*at `address`/],
        [{ "a.eth": { chainId: { [-1]: alice } } }, "Resolver", /at a\.eth: -1 is not a chain id/],
        [{ "a.eth": { coinType: { 60: alice } } }, "Resolver", /at a\.eth: .*\{ chainId: 1 \}/],
        [{ "a.eth": { coinType: { 1.5: "0x00" } } }, "Resolver", /at a\.eth: 1\.5 is not a coin/],
        [
          { "a.eth": { text: { avatar: `eip155:1/erc721:${alice}/1` } } },
          "Resolver",
          /at a\.eth: .*Write the https URL of the picture at `text\.avatar`/,
        ],
      ];
      for (const [table, reason, message] of cases) {
        const error = yield* refusal(table);
        assert.strictEqual(error._tag, "EnsError");
        if (error._tag !== "EnsError") continue;
        assert.strictEqual(error.reason._tag, reason);
        assert.match(error.message, message);
      }
      // a private key in place of a name is not repeated
      const key = "ab".repeat(32);
      assert.notInclude((yield* refusal({ [key]: {} })).message, key);
    }),
  );

  it.effect("two layers have nothing in common", () =>
    Effect.gen(function* () {
      const other = TestEns.layer({ "alice.eth": { address: bob } });
      assert.deepStrictEqual(yield* Effect.provide(Ens.address("alice.eth"), other), some(bob));
      assert.deepStrictEqual(yield* Effect.provide(Ens.address("alice.eth"), Names), some(alice));
    }),
  );
});
