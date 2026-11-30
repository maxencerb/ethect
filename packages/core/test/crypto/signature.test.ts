import { assert, describe, it } from "@effect/vitest";
import { Result } from "effect";
import { parseSignature, serializeSignature } from "viem";
import * as Secp256k1 from "../../src/crypto/Secp256k1.ts";
import * as Signature from "../../src/crypto/Signature.ts";
import type { Hash, Hex } from "../../src/index.ts";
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
    assert.deepStrictEqual(ok(Signature.fromHex(hex)), signature);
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
      assert.deepStrictEqual(ok(Signature.fromHex(withV(signature, v))), { ...signature, yParity });
    }
    for (const v of ["02", "1a", "1d", "25", "26", "ff"]) {
      assert.include(failure(Signature.fromHex(withV(signature, v))).message, "0, 1, 27 or 28");
    }
  });

  it("pads r and s to 32 bytes", () => {
    const signature = { r: 1n, s: 2n, yParity: 1 } as const;
    const hex = Signature.toHex(signature);
    assert.strictEqual(hex, `0x${"0".repeat(63)}1${"0".repeat(63)}21c`);
    assert.deepStrictEqual(ok(Signature.fromHex(hex)), signature);
  });

  it.prop("flips a high s, with its parity", [Account, Digest], ([index, digest]) => {
    const { address, key } = accounts[index]!;
    const signature = ok(Secp256k1.sign(digest, key));
    const high = mirrored(signature);
    assert.isTrue(high.s > Secp256k1.order / 2n);
    assert.deepStrictEqual(ok(Signature.fromHex(Signature.toHex(high))), signature);
    for (const bytes of [compact(high), Signature.toHex(high)]) {
      assert.deepStrictEqual(ok(Signature.recoverable(bytes, digest, address)), signature);
    }
  });

  it.prop("finds the parity of a 64-byte signature", [Account, Digest], ([index, digest]) => {
    const { address, key } = accounts[index]!;
    const signature = ok(Secp256k1.sign(digest, key));
    assert.deepStrictEqual(
      ok(Signature.recoverable(compact(signature), digest, address)),
      signature,
    );
  });

  it("finds both parities", () => {
    const found = accounts.flatMap(({ address, key }) =>
      digests.map((digest) => {
        const signature = ok(Secp256k1.sign(digest, key));
        return ok(Signature.recoverable(compact(signature), digest, address)).yParity;
      }),
    );
    assert.sameMembers([...new Set(found)], [0, 1]);
  });

  it.prop("takes a 65-byte signature of the account", [Account, Digest], ([index, digest]) => {
    const { address, key } = accounts[index]!;
    const signature = ok(Secp256k1.sign(digest, key));
    assert.deepStrictEqual(
      ok(Signature.recoverable(Signature.toHex(signature), digest, address)),
      signature,
    );
  });

  it("refuses a 65-byte signature that does not recover the account", () => {
    const [signer, other] = accounts;
    const [digest, another] = digests;
    const signature = ok(Secp256k1.sign(digest!, signer!.key));
    const bytes = Signature.toHex(signature);
    // of another key
    const wrongKey = failure(Signature.recoverable(bytes, digest!, other!.address));
    assert.strictEqual(wrongKey._tag, "SignatureError");
    assert.include(wrongKey.message, other!.address);
    // of another digest
    assert.include(
      failure(Signature.recoverable(bytes, another!, signer!.address)).message,
      another!,
    );
    // with the parity that is not its own: the `v` is the signer's word, and it is checked
    for (const v of signature.yParity === 0 ? ["01", "1c"] : ["00", "1b"]) {
      const flipped = failure(Signature.recoverable(withV(signature, v), digest!, signer!.address));
      assert.include(flipped.message, signer!.address);
    }
    // read alone, the same bytes are a signature: only the account tells
    assert.deepStrictEqual(ok(Signature.fromHex(bytes)), signature);
  });

  it("refuses a 64-byte signature of another key, or of another digest", () => {
    const [signer, other] = accounts;
    const [digest, another] = digests;
    const signature = compact(ok(Secp256k1.sign(digest!, signer!.key)));
    const wrongKey = failure(Signature.recoverable(signature, digest!, other!.address));
    assert.strictEqual(wrongKey._tag, "SignatureError");
    assert.include(wrongKey.message, other!.address);
    assert.include(
      failure(Signature.recoverable(signature, another!, signer!.address)).message,
      another!,
    );
    // a digest that is not one recovers nobody
    assert.strictEqual(
      failure(Signature.recoverable(signature, "0x1234", signer!.address))._tag,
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
      Signature.fromHex(signature as Hex.Hex),
      Signature.recoverable(signature as Hex.Hex, digests[0]!, address),
    ]) {
      assert.strictEqual(failure(result)._tag, "SignatureError");
    }
  });
});
