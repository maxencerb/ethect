/** The `reason` of a `SignatureError` and of an `RlpError`, by who raises it. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import * as Secp256k1 from "../../src/crypto/Secp256k1.ts";
import { recoverable } from "../../src/crypto/signature/recoverable.ts";
import { type Hash, type Hex, Rlp, Signature } from "../../src/index.ts";
import { accounts, compact, mirrored, ok } from "./keys.ts";

const [signer, other] = accounts;
const digest: Hash.Hash = `0x${"11".repeat(32)}`;
const signature = ok(Secp256k1.sign(digest, signer!.key));
const bytes = Signature.toHex(signature);
const zeros: Hex.Hex = `0x${"00".repeat(64)}1b`;
/** What JavaScript or a form gives where the types say something else. */
const wrong = (value: unknown) => value as never;

const authorization = {
  chainId: 1n,
  address: other!.address,
  nonce: 0n,
  yParity: signature.yParity,
  r: `0x${signature.r.toString(16)}`,
  s: `0x${signature.s.toString(16)}`,
} as const;
const upper = mirrored(signature);

const signatures: ReadonlyArray<
  readonly [Signature.Error["reason"]["_tag"], string, Effect.Effect<unknown, Signature.Error>]
> = [
  ["InvalidSignature", "no hex", Signature.fromHex(wrong("a signature"))],
  ["InvalidSignature", "a byte short", Signature.fromHex(wrong(bytes.slice(0, -2) + "1"))],
  ["InvalidSignature", "a v of 29", Signature.fromHex(wrong(`${bytes.slice(0, -2)}1d`))],
  ["InvalidSignature", "an r and an s of zero", Signature.fromHex(zeros)],
  ["InvalidSignature", "no compact one", Signature.fromCompact(bytes)],
  ["InvalidSignature", "no DER", Signature.fromDer("0x30")],
  [
    "InvalidSignature",
    "a parity of an authorization",
    Signature.recoverAuthorization(wrong({ ...authorization, yParity: 2 })),
  ],
  [
    "InvalidSignature",
    "an s that no chain takes",
    Signature.recoverAuthorization({ ...authorization, s: `0x${upper.s.toString(16)}` }),
  ],
  ["MissingParity", "64 bytes", Signature.recover(digest, compact(signature))],
  ["NoSigner", "an r out of range", Signature.recover(digest, { ...signature, r: 0n })],
  ["NoSigner", "another account", Effect.fromResult(recoverable(bytes, digest, other!.address))],
  [
    "NoSigner",
    "an authorization of nobody",
    Signature.recoverAuthorization({ ...authorization, r: "0x0" }),
  ],
  ["InvalidMessage", "no digest", Signature.recover("0x11", bytes)],
  ["InvalidMessage", "half a byte", Signature.recoverMessage({ raw: "0x1" }, bytes)],
  ["InvalidMessage", "no typed data", Signature.hashTypedData(wrong({}))],
  [
    "InvalidMessage",
    "an authorization to no address",
    Signature.recoverAuthorization({ ...authorization, address: wrong("0x11") }),
  ],
];

const deep = (levels: number): Rlp.Item => (levels === 0 ? "0x" : [deep(levels - 1)]);

const items: ReadonlyArray<
  readonly [Rlp.Error["reason"]["_tag"], string, Effect.Effect<unknown, Rlp.Error>]
> = [
  ["InvalidItem", "a number", Rlp.encode(wrong(1))],
  ["InvalidItem", "half a byte in a list", Rlp.encode(["0x1"])],
  ["InvalidBytes", "no hex", Rlp.decode(wrong("bytes"))],
  ["InvalidBytes", "no byte", Rlp.decode("0x")],
  ["InvalidBytes", "cut", Rlp.decode("0x8211")],
  ["InvalidBytes", "more after it", Rlp.decode("0x0101")],
  ["InvalidBytes", "a length in too many bytes", Rlp.decode("0xb80111")],
  ["InvalidBytes", "a byte with a length", Rlp.decode("0x8101")],
  ["TooDeep", "a list to write", Rlp.encode(deep(65))],
  ["TooDeep", "a list to read", Rlp.decode(nested())],
];

/** 65 lists, each in the one before: the bytes that a program cannot make with `Rlp.encode`. */
function nested(): Hex.Hex {
  let inner = "c0";
  for (let level = 1; level < 65; level++) {
    const size = inner.length / 2;
    inner = (size <= 55 ? (0xc0 + size).toString(16) : `f8${size.toString(16)}`) + inner;
  }
  return `0x${inner}`;
}

describe("the reason of a SignatureError and of an RlpError", () => {
  it.effect.each([...signatures, ...items])("%s: %s", ([tag, , effect]) =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(effect as Effect.Effect<unknown, Signature.Error>);
      assert.deepStrictEqual(failure.reason, { _tag: tag } as never);
    }),
  );

  it("is that of the Result too, with the words it had", () => {
    const refused = Signature.recoverResult(digest, compact(signature));
    assert.isTrue(Result.isFailure(refused));
    if (Result.isFailure(refused)) {
      assert.strictEqual(refused.failure.reason._tag, "MissingParity");
      assert.include(refused.failure.message, "v says which");
    }
  });
});
