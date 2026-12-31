import { assert, describe, it } from "@effect/vitest";
import { HDKey } from "@scure/bip32";
import { Effect, Redacted, Schema } from "effect";
import * as Secp256k1 from "../../src/crypto/Secp256k1.ts";
import { Hex } from "../../src/index.ts";
import { Mnemonic } from "../../src/mnemonic.ts";
import { tweaked } from "../../src/mnemonic/derivation.ts";
import { bytesOf } from "./kit.ts";

const Index = Schema.Struct({
  index: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 ** 31 - 1 })),
  hardened: Schema.Boolean,
});

/** The 32 bytes of a number. */
const scalar = (value: bigint) => bytesOf(`0x${value.toString(16).padStart(64, "0")}`);

const seed = Redacted.make(new Uint8Array(64).fill(7));

describe("Mnemonic.privateKey", () => {
  it.effect.prop(
    "derives the key the reference implementation does, at any path of any seed",
    [
      // a seed of zeros is refused, and has a test of its own
      Schema.Union([16, 32, 64].map((size) => Hex.sized(size))).check(
        Schema.makeFilter((seed) => /[1-9a-f]/i.test(seed.slice(2))),
      ),
      Schema.Array(Index).check(Schema.isMaxLength(6)),
    ],
    ([seed, indexes]) =>
      Effect.gen(function* () {
        const parts = indexes.map(({ index, hardened }) => `${index}${hardened ? "'" : ""}`);
        const path = ["m", ...parts].join("/");
        const key = yield* Mnemonic.privateKey(Redacted.make(bytesOf(seed)), path);
        const reference = HDKey.fromMasterSeed(bytesOf(seed)).derive(path).privateKey!;
        assert.strictEqual(Redacted.value(key), Hex.fromBytes(reference));
      }),
  );

  it("Mnemonic.path is the path of the account at an index", () => {
    assert.strictEqual(Mnemonic.path(0), "m/44'/60'/0'/0/0");
    assert.strictEqual(Mnemonic.path(12), "m/44'/60'/0'/0/12");
  });

  it.effect.each([
    "",
    "m/",
    "M/0",
    "44'/60'/0'/0/0",
    "m/44'/60'/0'/0/0/",
    "m//0",
    "m/44h/60h",
    "m/44''/60'",
    "m/-1",
    "m/1.5",
    // the first index that is not one, and 256 indexes
    "m/2147483648",
    "m/2147483648'",
    `m${"/0".repeat(256)}`,
    Mnemonic.path(-1),
    Mnemonic.path(0.5),
  ])("%s is no path", (path) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Mnemonic.privateKey(seed, path));
      assert.strictEqual(error._tag, "MnemonicError");
      assert.strictEqual(error.reason._tag, "InvalidPath");
      assert.strictEqual(
        error.message,
        `Expected a path such as m/44'/60'/0'/0/0, each index below 2^31, got ${path}`,
      );
    }),
  );

  it.effect.each([
    "m/ 1",
    "m/0x1",
    Mnemonic.path(Number.NaN),
    Mnemonic.path(1e21),
    // a secret in the wrong place
    "legal winner thank year wave sausage worth useful legal winner thank yellow",
    `0x${"ab".repeat(32)}`,
  ])("%s is no path, and is not repeated", (path) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Mnemonic.privateKey(seed, path));
      assert.strictEqual(error.reason._tag, "InvalidPath");
      assert.strictEqual(
        error.message,
        "Expected a path such as m/44'/60'/0'/0/0, each index below 2^31, got text with other characters",
      );
    }),
  );

  it.effect("what is no text is no path either", () =>
    Effect.gen(function* () {
      for (const path of [null, 1, ["m/0"], {}]) {
        const error = yield* Effect.flip(Mnemonic.privateKey(seed, path as never));
        assert.strictEqual(error.reason._tag, "InvalidPath");
      }
    }),
  );

  it.effect("a seed of zeros is none: its bytes were wiped before the key was asked for", () =>
    Effect.gen(function* () {
      const bytes = new Uint8Array(64).fill(7);
      const key = Mnemonic.privateKey(Redacted.make(bytes), Mnemonic.path(0));
      yield* key;
      // the seed is the caller's: deriving from it leaves it as it was
      assert.deepStrictEqual(bytes, new Uint8Array(64).fill(7));
      bytes.fill(0);
      const error = yield* Effect.flip(key);
      assert.strictEqual(error.reason._tag, "InvalidSeed");
      assert.strictEqual(
        error.message,
        "Every byte of the seed is zero: it was wiped, or never filled",
      );
      // one bit is enough
      bytes[63] = 1;
      yield* key;
    }),
  );

  it.effect("a seed is 16 to 64 bytes: fewer would be a wallet anyone can open", () =>
    Effect.gen(function* () {
      const wiped = Redacted.make(new Uint8Array(64));
      Redacted.wipeUnsafe(wiped);
      const seeds = [
        ...[0, 15, 65].map((size) => Redacted.make(new Uint8Array(size))),
        // what a caller without types could give
        wiped,
        new Uint8Array(64),
        Redacted.make("0x00"),
      ];
      for (const value of seeds) {
        const error = yield* Effect.flip(Mnemonic.privateKey(value as never, Mnemonic.path(0)));
        assert.strictEqual(error.reason._tag, "InvalidSeed");
        assert.match(error.message, /^Expected a seed of 16 to 64 bytes, got \d+$/);
      }
    }),
  );

  // No seed is known that leads there: it would be one in 2^127.
  it("a key and what is added to it make a key, below the order and above zero", () => {
    const last = scalar(Secp256k1.order - 1n);
    assert.deepStrictEqual(tweaked(scalar(2n), scalar(3n)), scalar(5n));
    // past the order, the sum goes round
    assert.deepStrictEqual(tweaked(last, scalar(3n)), scalar(2n));
    // nothing added is a key too
    assert.deepStrictEqual(tweaked(scalar(2n), scalar(0n)), scalar(2n));
    assert.isUndefined(tweaked(last, scalar(1n)));
    assert.isUndefined(tweaked(scalar(1n), scalar(Secp256k1.order)));
    assert.isUndefined(tweaked(scalar(1n), scalar(2n ** 256n - 1n)));
  });
});
