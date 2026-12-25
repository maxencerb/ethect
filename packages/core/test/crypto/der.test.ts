/** Signatures in DER, as OpenSSL writes them, and every way to write one wrong. */
import { generateKeyPairSync, sign } from "node:crypto";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Redacted, Result } from "effect";
import * as Secp256k1 from "../../src/crypto/Secp256k1.ts";
import { Hash, Hex, Signature, Signer, SignOnly } from "../../src/index.ts";
import { Account, accounts, compact, Digest, mirrored, ok } from "./keys.ts";

/** A signature in DER, as noble writes it. */
const derOf = ({ r, s }: { readonly r: bigint; readonly s: bigint }) =>
  new secp256k1.Signature(r, s).toBytes("der");
const wordsOf = (r: bigint, s: bigint) => compact({ r, s });

describe("Signature.fromDer", () => {
  it.effect("reads what OpenSSL signs, short and long, low s and high", () =>
    Effect.gen(function* () {
      const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "secp256k1" });
      const point = publicKey.export({ type: "spki", format: "der" }).subarray(-65);
      const lengths = new Set<number>();
      let high = 0;
      for (let index = 0; index < 600; index++) {
        const message = Uint8Array.of(index >> 8, index & 0xff);
        const der = sign("sha256", message, privateKey);
        const signature = yield* Signature.fromDer(der);
        assert.strictEqual(Hex.size(signature), 64);
        assert.isTrue(
          secp256k1.verify(ok(Hex.toBytesResult(signature)), message, point, { lowS: false }),
        );
        lengths.add(der.length);
        if (BigInt(Hex.slice(signature, 32)) > Secp256k1.order / 2n) high++;
      }
      // both integers with a zero in front, one, or none
      assert.includeMembers([...lengths], [70, 71, 72]);
      assert.isAbove(high, 100);
    }),
  );

  it.effect.prop("gives what Signer.fromSign takes", [Account, Digest], ([index, raw]) =>
    Effect.gen(function* () {
      const { address, hex, key } = accounts[index]!;
      // a KMS signs with either s
      for (const turned of [(signature: Signature.Signature) => signature, mirrored]) {
        const kms = SignOnly.fromSign({
          address,
          sign: (digest) =>
            Signature.fromDer(derOf(turned(ok(Secp256k1.sign(digest, key))))).pipe(Effect.orDie),
        });
        assert.strictEqual(
          yield* Signer.signMessage({ raw }).pipe(Effect.provide(kms)),
          yield* Signer.signMessage({ raw }).pipe(
            Effect.provide(SignOnly.privateKey(Redacted.make(hex))),
          ),
        );
      }
    }),
  );

  it.effect("makes both numbers 32 bytes long, and takes hex as it takes bytes", () =>
    Effect.gen(function* () {
      const greatest = Secp256k1.order - 1n;
      for (const [r, s] of [
        [1n, 1n],
        [0x7fn, 0x80n],
        [2n ** 248n - 1n, 2n ** 247n],
        [greatest, greatest],
      ] as const) {
        const der = derOf({ r, s });
        assert.strictEqual(yield* Signature.fromDer(der), wordsOf(r, s));
        assert.strictEqual(yield* Signature.fromDer(Hex.fromBytes(der)), wordsOf(r, s));
      }
    }),
  );

  it("takes one writing of a signature: whatever byte is changed, added or removed", () => {
    const digest = Hash.keccak256Utf8("an order");
    const signature = ok(Secp256k1.sign(digest, accounts[0]!.key));
    for (const { r, s } of [signature, mirrored(signature), { r: 0x7fn, s: 0x80n }]) {
      const der = derOf({ r, s });
      const changed = Array.from(der).flatMap((was, at) => [
        ...Array.from({ length: 256 }, (_, byte) => der.with(at, byte)),
        Uint8Array.from([...der.subarray(0, at), ...der.subarray(at + 1)]),
        Uint8Array.from([...der.subarray(0, at), 0, ...der.subarray(at)]),
        // and with the size that then says so
        Uint8Array.from([0x30, der.length - 1, ...der.subarray(2, at + 2), 0, was]),
      ]);
      let taken = 0;
      for (const bytes of changed) {
        const read = Signature.fromDerResult(bytes);
        if (Result.isFailure(read)) continue;
        taken++;
        const [r, s] = [Hex.slice(read.success, 0, 32), Hex.slice(read.success, 32)];
        assert.deepStrictEqual(derOf({ r: BigInt(r), s: BigInt(s) }), bytes);
      }
      assert.isAbove(taken, 100);
    }
  });

  it.effect("refuses what is no signature in DER, and numbers out of their range", () =>
    Effect.gen(function* () {
      const list = (...parts: ReadonlyArray<string>): Hex.Hex => {
        const body = parts.join("");
        return `0x30${(body.length / 2).toString(16).padStart(2, "0")}${body}`;
      };
      const order = `022100${Secp256k1.order.toString(16)}`;
      const form = "Expected a signature in DER";
      const range = "above zero and below the order";
      const cases: ReadonlyArray<readonly [name: string, der: unknown, says: string]> = [
        ["no byte", "0x", form],
        ["half a byte", "0x300", form],
        ["no hex", "a signature", form],
        ["nothing", undefined, form],
        ["64 bytes, r then s", `0x${"11".repeat(64)}`, form],
        ["an r alone", list("020101"), form],
        ["three numbers", list("020101", "020101", "020101"), form],
        ["a number of no byte", list("0200", "020101"), form],
        ["a negative r", list("020180", "020101"), form],
        ["a zero too many", list("02020001", "020101"), form],
        ["another kind than a number", list("030101", "020101"), form],
        ["a size written in two bytes", "0x308106020101020101", form],
        ["a size with no end", "0x3080020101020101", form],
        ["an s cut short", "0x3006020101020201", form],
        ["a byte after it", `${list("020101", "020101")}00`, form],
        ["an r of zero", list("020100", "020101"), range],
        ["an s of zero", list("020101", "020100"), range],
        ["the order as r", list(order, "020101"), range],
        ["the order as s", list("020101", order), range],
        ["an s of 33 bytes", list("020101", `0221${"01".repeat(33)}`), range],
      ];
      for (const [name, der, says] of cases) {
        const error = yield* Effect.flip(Signature.fromDer(der as Hex.Hex));
        assert.strictEqual(error._tag, "SignatureError", name);
        assert.include(error.message, says, name);
      }
    }),
  );
});
