import { assert, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import {
  hashMessage,
  hashTypedData,
  parseCompactSignature,
  parseSignature,
  serializeCompactSignature,
  serializeSignature,
  signatureToCompactSignature,
} from "viem";
import * as Secp256k1 from "../../src/crypto/Secp256k1.ts";
import * as Signature from "../../src/crypto/Signature.ts";
import { recoverable } from "../../src/crypto/signature/recoverable.ts";
import { Hash, type Hex } from "../../src/index.ts";
import * as Fixtures from "./typedData.fixtures.ts";
import { Account, accounts, compact, Digest, mirrored, ok } from "./keys.ts";

const digests: ReadonlyArray<Hash.Hash> = ["11", "22", "33", "44"].map(
  (byte) => `0x${byte.repeat(32)}` as const,
);

/** A signature of 65 bytes with its last byte replaced. */
const withV = (signature: Signature.Signature, v: string): Hex.Hex =>
  `${Signature.toHex(signature).slice(0, -2)}${v}` as Hex.Hex;

const failure = (result: Result.Result<unknown, Signature.Error>) => ok(Result.flip(result));

describe("Signature", () => {
  it.prop("is 65 bytes as viem writes and reads them", [Account, Digest], ([index, digest]) => {
    const signature = ok(Secp256k1.sign(digest, accounts[index]!.key));
    const hex = Signature.toHex(signature);
    const viem = parseSignature(hex);
    assert.strictEqual(hex, serializeSignature(viem));
    assert.deepStrictEqual(signature, {
      r: BigInt(viem.r),
      s: BigInt(viem.s),
      yParity: viem.yParity,
    });
    assert.deepStrictEqual(ok(Signature.fromHexResult(hex)), signature);
  });

  it("reads v as 0, 1, 27 or 28", () => {
    const signature = ok(Secp256k1.sign(digests[0]!, accounts[0]!.key));
    for (const [v, yParity] of [
      ["00", 0],
      ["01", 1],
      ["1b", 0],
      ["1c", 1],
      ["1B", 0],
      ["1C", 1],
    ] as const) {
      assert.deepStrictEqual(ok(Signature.fromHexResult(withV(signature, v))), {
        ...signature,
        yParity,
      });
    }
    for (const v of ["02", "1a", "1d", "25", "26", "ff"]) {
      assert.include(
        failure(Signature.fromHexResult(withV(signature, v))).message,
        "0, 1, 27 or 28",
      );
    }
  });

  it("pads r and s to 32 bytes", () => {
    const signature = { r: 1n, s: 2n, yParity: 1 } as const;
    const hex = Signature.toHex(signature);
    assert.strictEqual(hex, `0x${"0".repeat(63)}1${"0".repeat(63)}21c`);
    assert.deepStrictEqual(ok(Signature.fromHexResult(hex)), signature);
  });

  it.prop("flips a high s, with its parity", [Account, Digest], ([index, digest]) => {
    const { address, key } = accounts[index]!;
    const signature = ok(Secp256k1.sign(digest, key));
    const high = mirrored(signature);
    assert.isTrue(high.s > Secp256k1.order / 2n);
    assert.deepStrictEqual(ok(Signature.fromHexResult(Signature.toHex(high))), signature);
    for (const bytes of [compact(high), Signature.toHex(high)]) {
      assert.deepStrictEqual(ok(recoverable(bytes, digest, address)), signature);
    }
  });

  it.prop("finds the parity of a 64-byte signature", [Account, Digest], ([index, digest]) => {
    const { address, key } = accounts[index]!;
    const signature = ok(Secp256k1.sign(digest, key));
    assert.deepStrictEqual(ok(recoverable(compact(signature), digest, address)), signature);
  });

  it("finds both parities", () => {
    const found = accounts.flatMap(({ address, key }) =>
      digests.map((digest) => {
        const signature = ok(Secp256k1.sign(digest, key));
        return ok(recoverable(compact(signature), digest, address)).yParity;
      }),
    );
    assert.sameMembers([...new Set(found)], [0, 1]);
  });

  it.prop("takes a 65-byte signature of the account", [Account, Digest], ([index, digest]) => {
    const { address, key } = accounts[index]!;
    const signature = ok(Secp256k1.sign(digest, key));
    assert.deepStrictEqual(ok(recoverable(Signature.toHex(signature), digest, address)), signature);
  });

  it("refuses a 65-byte signature that does not recover the account", () => {
    const [signer, other] = accounts;
    const [digest, another] = digests;
    const signature = ok(Secp256k1.sign(digest!, signer!.key));
    const bytes = Signature.toHex(signature);
    // of another key
    const wrongKey = failure(recoverable(bytes, digest!, other!.address));
    assert.strictEqual(wrongKey._tag, "SignatureError");
    assert.include(wrongKey.message, other!.address);
    // of another digest
    assert.include(failure(recoverable(bytes, another!, signer!.address)).message, another!);
    // with the parity that is not its own: the `v` is the signer's word, and it is checked
    for (const v of signature.yParity === 0 ? ["01", "1c"] : ["00", "1b"]) {
      const flipped = failure(recoverable(withV(signature, v), digest!, signer!.address));
      assert.include(flipped.message, signer!.address);
    }
    // read alone, the same bytes are a signature: only the account tells
    assert.deepStrictEqual(ok(Signature.fromHexResult(bytes)), signature);
  });

  it("refuses a 64-byte signature of another key, or of another digest", () => {
    const [signer, other] = accounts;
    const [digest, another] = digests;
    const signature = compact(ok(Secp256k1.sign(digest!, signer!.key)));
    const wrongKey = failure(recoverable(signature, digest!, other!.address));
    assert.strictEqual(wrongKey._tag, "SignatureError");
    assert.include(wrongKey.message, other!.address);
    assert.include(failure(recoverable(signature, another!, signer!.address)).message, another!);
    // a digest that is not one recovers nobody
    assert.strictEqual(
      failure(recoverable(signature, "0x1234", signer!.address))._tag,
      "SignatureError",
    );
  });

  it.each([
    ["nothing", "0x"],
    ["63 bytes", `0x${"11".repeat(63)}`],
    ["66 bytes", `0x${"11".repeat(66)}`],
    ["no prefix", "11".repeat(65)],
    ["digits that are not hex", `0x${"zz".repeat(65)}`],
    ["an r of zero", `0x${"00".repeat(32)}${"11".repeat(32)}1b`],
    ["an s of zero", `0x${"11".repeat(32)}${"00".repeat(32)}1b`],
    ["an r above the order", `0x${"ff".repeat(32)}${"11".repeat(32)}1b`],
    ["an s above the order", `0x${"11".repeat(32)}${"ff".repeat(32)}`],
  ] as const)("refuses %s", (_, signature) => {
    const { address } = accounts[0]!;
    for (const result of [
      Signature.fromHexResult(signature as Hex.Hex),
      recoverable(signature as Hex.Hex, digests[0]!, address),
    ]) {
      assert.strictEqual(failure(result)._tag, "SignatureError");
    }
  });
});

describe("a compact signature", () => {
  // the two examples of EIP-2098, whose key is in the text of the standard
  it.effect.each([
    [
      "Hello World",
      0,
      "0x68a020a209d3d56c46f38cc50a33f704f4a9a10a59377f8dd762ac66910e9b907e865ad05c4035ab5792787d4a0297a43617ae897930a6fe4d822b8faea52064",
    ],
    [
      "It's a small(er) world",
      1,
      "0x9328da16089fcba9bececa81663203989f2df5fe1faa6291a45381c81bd17f76939c6d6b623b42da56557e5e734a43dc83345ddfadec52cbe24d0cc64f550793",
    ],
  ] as const)("of %s is as EIP-2098 writes it", ([message, yParity, expected]) =>
    Effect.gen(function* () {
      const digest = yield* Signature.hashMessage(message);
      const key = Uint8Array.from(
        { length: 32 },
        (_, at) => [0x12, 0x34, 0x56, 0x78, 0x90][at % 5]!,
      );
      const signature = ok(Secp256k1.sign(digest, key));
      assert.strictEqual(signature.yParity, yParity);
      assert.strictEqual(Signature.toCompact(signature), expected);
      assert.deepStrictEqual(yield* Signature.fromCompact(expected), signature);
    }),
  );

  it.prop("is what viem writes and reads", [Account, Digest], ([index, digest]) => {
    const { address, key } = accounts[index]!;
    const signature = ok(Secp256k1.sign(digest, key));
    const written = Signature.toCompact(signature);
    const viem = signatureToCompactSignature(parseSignature(Signature.toHex(signature)));
    assert.strictEqual(written, serializeCompactSignature(viem));
    assert.deepStrictEqual(parseCompactSignature(written), viem);
    const read = ok(Signature.fromCompactResult(written));
    assert.deepStrictEqual(read, signature);
    assert.strictEqual(ok(Signature.recoverResult(digest, read)), address);
    // an s in the upper half has no room for the parity: the same signature is written low
    assert.strictEqual(Signature.toCompact(mirrored(signature)), written);
  });

  it("reads an s in the upper half as the same signature, written low", () => {
    const { key } = accounts[0]!;
    // the lowest there is: it leaves the first bit free for the parity
    const s = Secp256k1.order / 2n + 1n;
    const word = (scalar: bigint) => scalar.toString(16).padStart(64, "0");
    const { r } = ok(Secp256k1.sign(Hash.keccak256Utf8("high"), key));
    for (const [first, yParity] of [
      [0n, 1],
      [1n << 255n, 0],
    ] as const) {
      const compact = `0x${word(r)}${word(s | first)}` as const;
      const read = ok(Signature.fromCompactResult(compact));
      assert.deepStrictEqual(read, { r, s: Secp256k1.order - s, yParity });
    }
  });

  it("gives 64 bytes of hex, and toHex 65, for numbers no signer gives", () => {
    for (const s of [-1n, 0n, Secp256k1.order, Secp256k1.order + 1n, 2n ** 300n]) {
      for (const yParity of [0, 1] as const) {
        const odd = { r: s, s, yParity };
        assert.match(Signature.toCompact(odd), /^0x[0-9a-f]{128}$/);
        assert.match(Signature.toHex(odd), /^0x[0-9a-f]{130}$/);
      }
    }
  });

  it.each([
    ["nothing", "0x"],
    ["63 bytes", `0x${"11".repeat(63)}`],
    ["65 bytes", `0x${"11".repeat(65)}`],
    ["no prefix", "11".repeat(64)],
    ["an r of zero", `0x${"00".repeat(32)}${"11".repeat(32)}`],
    ["an s of zero, with a parity", `0x${"11".repeat(32)}80${"00".repeat(31)}`],
    ["an r above the order", `0x${"ff".repeat(32)}${"11".repeat(32)}`],
    ["undefined", undefined],
  ])("refuses %s", (_, compact) => {
    const { _tag } = failure(Signature.fromCompactResult(compact as Hex.Hex));
    assert.strictEqual(_tag, "SignatureError");
  });
});

describe("the digest a signer signs", () => {
  it.effect("is the one viem computes, for a message and for typed data", () =>
    Effect.gen(function* () {
      for (const message of ["", "hello world", "héllo", { raw: "0x68656c6c6f" }] as const) {
        assert.strictEqual(yield* Signature.hashMessage(message), hashMessage(message));
      }
      for (const data of Object.values(Fixtures.all)) {
        assert.strictEqual(yield* Signature.hashTypedData(data), hashTypedData(data as never));
      }
    }),
  );

  it.effect("recovers the signer with recover, as recoverMessage does", () =>
    Effect.gen(function* () {
      const { address, viem } = accounts[0]!;
      const signature = yield* Effect.promise(() => viem.signMessage({ message: "hello" }));
      const digest = yield* Signature.hashMessage("hello");
      assert.strictEqual(yield* Signature.recover(digest, signature), address);
      assert.strictEqual(yield* Signature.recoverMessage("hello", signature), address);
    }),
  );

  it.effect("fails on what cannot be hashed", () =>
    Effect.gen(function* () {
      const message = yield* Effect.flip(Signature.hashMessage({ raw: "0xzz" }));
      assert.strictEqual(message._tag, "SignatureError");
      const data = { ...Fixtures.mail, primaryType: "Nothing" };
      const typed = yield* Effect.flip(Signature.hashTypedData(data));
      assert.strictEqual(typed._tag, "SignatureError");
    }),
  );
});
