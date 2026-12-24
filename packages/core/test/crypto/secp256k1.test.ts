import { inspect } from "node:util";
import { assert, describe, it } from "@effect/vitest";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { Cause, Effect, Result } from "effect";
import { sign } from "viem/accounts";
import * as Secp256k1 from "../../src/crypto/Secp256k1.ts";
import { type Hash, Hex } from "../../src/index.ts";
import { Account, accounts, Digest, mirrored, ok } from "./keys.ts";

const digest: Hash.Hash = `0x${"5c".repeat(32)}`;

/** The tag of what a result failed with. */
const tagOf = (result: Result.Result<unknown, { readonly _tag: string }>) =>
  ok(Result.flip(result))._tag;

/** Every way a value gets written: printed, inspected, as JSON, and as the failure of an effect. */
const written = (value: unknown) =>
  [
    String(value),
    inspect(value, { depth: null, showHidden: true }),
    JSON.stringify(value, (_, part) => (typeof part === "bigint" ? part.toString(16) : part)),
    ...(value instanceof Error
      ? [value.message, value.stack, Cause.pretty(Cause.fail(value))]
      : []),
  ].join("\n");

/** A scalar as the 32 bytes of a key. */
const scalar = (value: bigint) =>
  Uint8Array.from({ length: 32 }, (_, index) =>
    Number((value >> BigInt(8 * (31 - index))) & 0xffn),
  );

describe("Secp256k1", () => {
  it("anvil's first account is the one Foundry publishes", () => {
    assert.strictEqual(accounts[0]!.viem.address, "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
  });

  it.each(accounts)("derives the public key and the address of $address", (account) => {
    const publicKey = ok(Secp256k1.publicKey(account.key));
    assert.strictEqual(publicKey, account.viem.publicKey);
    assert.strictEqual(ok(Secp256k1.address(publicKey)), account.address);
  });

  it.each(accounts)("reads the key of $address with the 0x prefix or without it", (account) => {
    const digits = account.hex.slice(2);
    for (const text of [account.hex, digits, digits.toUpperCase(), `0x${digits.toUpperCase()}`]) {
      assert.deepStrictEqual(ok(Secp256k1.privateKey(text)), account.key);
    }
  });

  it.each([
    ["no text", ""],
    ["the prefix alone", "0x"],
    ["31 bytes", "11".repeat(31)],
    // as long as a key without its prefix
    ["31 bytes with the prefix", `0x${"11".repeat(31)}`],
    ["33 bytes", "11".repeat(33)],
    ["33 bytes with the prefix", `0x${"11".repeat(33)}`],
    ["a prefix in capitals", `0X${"11".repeat(32)}`],
    ["two prefixes", `0x0x${"11".repeat(31)}`],
    ["digits that are not hex", "zz".repeat(32)],
    ["spaces around a key", ` ${"11".repeat(32)} `],
    ["two keys on two lines", `${"11".repeat(32)}\n${"11".repeat(32)}`],
    ["zero", "00".repeat(32)],
    ["zero with the prefix", `0x${"00".repeat(32)}`],
    ["the order", Secp256k1.order.toString(16)],
    ["the order with the prefix", `0x${Secp256k1.order.toString(16)}`],
    ["above the order", "ff".repeat(32)],
  ])("refuses a key written as %s", (_, text) => {
    assert.strictEqual(tagOf(Secp256k1.privateKey(text)), "InvalidKeyError");
  });

  it("has the order of the curve", () => {
    assert.strictEqual(Secp256k1.order, secp256k1.Point.Fn.ORDER);
  });

  it.effect.prop(
    "signs a digest as viem does, and recovers the signer",
    [Account, Digest],
    ([index, digest]) =>
      Effect.gen(function* () {
        const account = accounts[index]!;
        const signature = ok(Secp256k1.sign(digest, account.key));
        const expected = yield* Effect.promise(() =>
          sign({ hash: digest, privateKey: account.hex }),
        );
        assert.deepStrictEqual(signature, {
          r: BigInt(expected.r),
          s: BigInt(expected.s),
          yParity: expected.yParity,
        });
        assert.strictEqual(ok(Secp256k1.recover(digest, signature)), account.address);
      }),
  );

  it.effect.each(accounts)("signs canonically with the key of $address", (account) =>
    Effect.gen(function* () {
      for (const byte of ["00", "5c", "a7", "ff"]) {
        const digest: Hash.Hash = `0x${byte.repeat(32)}`;
        const signature = ok(Secp256k1.sign(digest, account.key));
        const expected = yield* Effect.promise(() =>
          sign({ hash: digest, privateKey: account.hex }),
        );
        assert.deepStrictEqual(
          [signature.r, signature.s, signature.yParity],
          [BigInt(expected.r), BigInt(expected.s), expected.yParity],
        );
        assert.isTrue(signature.s <= Secp256k1.order / 2n, "a low s");
        assert.deepStrictEqual(
          ok(Secp256k1.sign(digest, account.key)),
          signature,
          "the same bytes",
        );
        assert.strictEqual(ok(Secp256k1.recover(digest, signature)), account.address);
        // the mirrored signature is of the same key, and no node takes it
        assert.strictEqual(ok(Secp256k1.recover(digest, mirrored(signature))), account.address);
      }
    }),
  );

  it("recovers another address from the other parity, or from another digest", () => {
    const { address, key } = accounts[0]!;
    const signature = ok(Secp256k1.sign(digest, key));
    const flipped = { ...signature, yParity: signature.yParity === 0 ? 1 : 0 } as const;
    assert.notStrictEqual(Result.getOrUndefined(Secp256k1.recover(digest, flipped)), address);
    const other: Hash.Hash = `0x${"5d".repeat(32)}`;
    assert.notStrictEqual(Result.getOrUndefined(Secp256k1.recover(other, signature)), address);
  });

  it.each([
    ["no byte", Uint8Array.of()],
    ["31 bytes", new Uint8Array(31).fill(1)],
    ["33 bytes", new Uint8Array(33).fill(1)],
    ["zero", scalar(0n)],
    ["the order", scalar(Secp256k1.order)],
    ["above the order", scalar(2n ** 256n - 1n)],
  ])("refuses a key that is %s", (_, key) => {
    assert.strictEqual(tagOf(Secp256k1.publicKey(key)), "InvalidKeyError");
    assert.strictEqual(tagOf(Secp256k1.sign(digest, key)), "InvalidKeyError");
    assert.strictEqual(tagOf(Secp256k1.privateKey(Hex.fromBytes(key))), "InvalidKeyError");
    assert.strictEqual(tagOf(Secp256k1.privateKey(Hex.fromBytes(key).slice(2))), "InvalidKeyError");
  });

  it("takes the least and the greatest key", () => {
    for (const key of [scalar(1n), scalar(Secp256k1.order - 1n)]) {
      const signature = ok(Secp256k1.sign(digest, key));
      const address = ok(Result.flatMap(Secp256k1.publicKey(key), Secp256k1.address));
      assert.strictEqual(ok(Secp256k1.recover(digest, signature)), address);
    }
  });

  it("a key is in nothing a failure holds, and in nothing that is returned", () => {
    const marker = "5ec2e7";
    const texts = [
      `0x${marker.repeat(11)}`, // 33 bytes
      marker.repeat(11), // and without the prefix
      `0x${marker}`,
      `0x${"f".repeat(58)}${marker}`, // above the order
      `${"f".repeat(58)}${marker}`, // and without the prefix
      `0x${marker}zz`,
      `${marker.repeat(10)}zzzz`,
    ];
    const bytes = Uint8Array.from({ length: 33 }, (_, index) => [0x5e, 0xc2, 0xe7][index % 3]!);
    const refused: ReadonlyArray<Result.Result<unknown, Error>> = [
      ...texts.map(Secp256k1.privateKey),
      Secp256k1.publicKey(bytes),
      Secp256k1.sign(digest, bytes),
    ];
    for (const failure of refused.map((result) => ok(Result.flip(result)))) {
      assert.notInclude(written(failure), marker);
      assert.deepStrictEqual(Object.keys(failure), ["_tag"]);
    }
    // a key that is one: what it signs and its public key say nothing of it
    const { hex, key } = accounts[0]!;
    for (const result of [Secp256k1.sign(digest, key), Secp256k1.publicKey(key)]) {
      assert.notInclude(written(result), hex.slice(2));
    }
  });

  it("refuses a digest that is not 32 bytes, and a public key that is not uncompressed", () => {
    const { key } = accounts[0]!;
    for (const short of ["0x", "0x1234", `0x${"00".repeat(31)}`, `0x${"00".repeat(33)}`] as const) {
      assert.strictEqual(ok(Result.flip(Secp256k1.sign(short, key)))._tag, "InvalidHexError");
      const recovered = Secp256k1.recover(short, { r: 1n, s: 1n, yParity: 0 });
      assert.strictEqual(ok(Result.flip(recovered))._tag, "InvalidHexError");
    }
    const compressed = `0x02${"11".repeat(32)}` as const;
    const hybrid = `0x06${"11".repeat(64)}` as const;
    for (const publicKey of [compressed, hybrid, "0x04"] as const) {
      const failure = ok(Result.flip(Secp256k1.address(publicKey)));
      assert.strictEqual(failure._tag, "InvalidHexError");
      assert.include(failure.message, "uncompressed public key");
    }
  });

  it("does not quote a private key that is given as the digest", () => {
    const { hex, key } = accounts[0]!;
    const { message } = ok(Result.flip(Secp256k1.sign(hex.slice(2) as Hash.Hash, key)));
    assert.strictEqual(
      message,
      "Expected a digest: 32 bytes of 0x-prefixed hex, got a text of 64 characters",
    );
  });

  it.each([
    ["an r of zero", { r: 0n, s: 1n }],
    ["an s of zero", { r: 1n, s: 0n }],
    ["an r at the order", { r: Secp256k1.order, s: 1n }],
    ["an s at the order", { r: 1n, s: Secp256k1.order }],
    ["a negative r", { r: -1n, s: 1n }],
    // no point of the curve has this x
    ["an r that is on no point", { r: 5n, s: 1n }],
  ])("recovers nothing from a signature with %s", (_, scalars) => {
    const failure = ok(Result.flip(Secp256k1.recover(digest, { ...scalars, yParity: 0 })));
    assert.strictEqual(failure._tag, "SignatureError");
  });
});
