import { assert, describe, it } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import { Hash, Hex, Signer, SignOnly } from "../../../src/index.ts";
import { accounts } from "../../crypto/keys.ts";

const [first, second, third] = accounts as [
  (typeof accounts)[number],
  (typeof accounts)[number],
  (typeof accounts)[number],
];
const digest = Hash.keccak256Utf8("a digest");
const keyOf = ({ hex }: typeof first) => Redacted.make(hex);

/** A signature of the digest with each account that signs one. */
const signed = Effect.gen(function* () {
  const { accounts, signDigest } = yield* Signer.Digests;
  return yield* Effect.forEach(yield* accounts, (account) => signDigest(account, digest));
});

const kms = (sign: (digest: Hex.Hex) => Effect.Effect<Hex.Hex, Signer.Error>) => ({
  address: second.address,
  sign,
});
const byViem = (hash: Hex.Hex) => Effect.promise(() => second.viem.sign({ hash }));

describe("Signer.Digests", () => {
  it.effect("signs 32 bytes as they are, with a key and with a KMS", () =>
    Effect.gen(function* () {
      const expected = yield* Effect.promise(() => first.viem.sign({ hash: digest }));
      assert.deepStrictEqual(yield* Effect.provide(signed, Signer.privateKey(keyOf(first))), [
        expected,
      ]);
      assert.deepStrictEqual(yield* Effect.provide(signed, SignOnly.privateKey(keyOf(first))), [
        expected,
      ]);
      const theirs = yield* byViem(digest);
      assert.deepStrictEqual(yield* Effect.provide(signed, Signer.fromSign(kms(byViem))), [theirs]);
      assert.deepStrictEqual(yield* Effect.provide(signed, SignOnly.fromSign(kms(byViem))), [
        theirs,
      ]);
    }),
  );

  it.effect("is refused for an account it does not hold, and a signature of another key", () =>
    Effect.gen(function* () {
      const other = Signer.Digests.use(({ signDigest }) => signDigest(third.address, digest));
      const error = yield* Effect.flip(Effect.provide(other, Signer.privateKey(keyOf(first))));
      assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "Unauthorized");
      const wrong = kms((hash) => Effect.promise(() => third.viem.sign({ hash })));
      const refused = yield* Effect.flip(Effect.provide(signed, Signer.fromSign(wrong)));
      assert.strictEqual(refused._tag === "SignerError" && refused.reason._tag, "InvalidKey");
    }),
  );

  it.effect("holds, among several signers, the accounts of those that sign digests", () =>
    Effect.gen(function* () {
      const asked = Signer.make({
        address: third.address,
        signTransaction: () => Effect.die("not asked"),
        signMessage: () => Effect.die("not asked"),
        signTypedData: () => Effect.die("not asked"),
      });
      const together = Signer.all([
        asked,
        Signer.privateKey(keyOf(first)),
        Signer.fromSign(kms(byViem)),
      ]);
      const held = yield* Effect.provide(
        Signer.Digests.use(({ accounts }) => accounts),
        together,
      );
      assert.deepStrictEqual(held, [first.address, second.address]);
      assert.lengthOf(yield* Effect.provide(signed, together), 2);
    }),
  );
});
