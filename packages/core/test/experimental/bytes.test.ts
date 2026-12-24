import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Result } from "effect";
import { Frame, FrameTx, Prover } from "../../src/experimental.ts";
import { Address, type Hex } from "../../src/index.ts";
import { ok } from "../crypto/keys.ts";
import geth from "./fixtures/geth.json" with { type: "json" };
import vectors from "./fixtures/vectors.json" with { type: "json" };
import { alice, at, CHAIN, key } from "./node.ts";

const gas = { execution: 30_000n, state: 0n };

/** The published examples of EIP-8141, at the commit `FrameTx.spec` names. */
const published = vectors as ReadonlyArray<{
  readonly name: string;
  readonly rawTransaction: Hex.Hex;
  readonly sigHash?: Hex.Hex;
  readonly txHash?: Hex.Hex;
}>;
const refused = ["mixed-stripped", "elided-flag-set"];

describe("the published transactions of EIP-8141", () => {
  it.each(published.filter(({ name }) => !refused.includes(name)))(
    "$name: read, written to the same bytes, and hashed",
    ({ rawTransaction, txHash }) => {
      const transaction = ok(FrameTx.decode(rawTransaction));
      assert.strictEqual(ok(FrameTx.encode(transaction)), rawTransaction);
      assert.strictEqual(ok(FrameTx.hash(transaction)), txHash);
    },
  );

  it.each(published.filter(({ name }) => refused.includes(name)))(
    "$name, which is no transaction, is refused",
    ({ rawTransaction }) => {
      const read = FrameTx.decode(rawTransaction);
      assert.isTrue(Result.isFailure(read));
    },
  );

  it("a proof of the hash says how much of it is signed, and one of other bytes says which", () => {
    const { proofs } = ok(
      FrameTx.decode(published.find(({ name }) => name === "mixed-signatures")!.rawTransaction),
    );
    assert.deepStrictEqual(
      proofs.map(({ message }) => message),
      [32, 40],
    );
    const mixed = ok(
      FrameTx.decode(published.find(({ name }) => name === "mixed")!.rawTransaction),
    );
    assert.strictEqual(mixed.proofs[0]!.message, 32);
    assert.isString(mixed.proofs[1]!.message);
  });
});

describe("FrameTx.decode", () => {
  const raw = geth.raw as Hex.Hex;

  it.each([
    ["0x", "nothing"],
    ["0x02c0", "another type"],
    ["0x06", "no list"],
    ["0x06c0", "an empty list"],
    [`${raw}00`, "a byte too many"],
    [raw.slice(0, -2), "a byte too few"],
    ["0x06zz", "no hex"],
  ])("%s is refused: %s", (bytes) => {
    const read = FrameTx.decode(bytes as Hex.Hex);
    assert.isTrue(Result.isFailure(read) && read.failure._tag === "FrameTxInvalid");
  });

  it("never throws, whichever byte is changed: it fails, or gives what is written back", () => {
    const digits = raw.slice(2);
    for (let index = 0; index < digits.length; index += 2) {
      for (const byte of ["00", "7f", "80", "b8", "c0", "ff"]) {
        const changed = `0x${digits.slice(0, index)}${byte}${digits.slice(index + 2)}` as Hex.Hex;
        const read = FrameTx.decode(changed);
        if (Result.isSuccess(read)) assert.strictEqual(ok(FrameTx.encode(read.success)), changed);
      }
    }
  });
});

describe("a transaction made here", () => {
  const made = Effect.gen(function* () {
    const me = yield* Prover.privateKey(key);
    const batch = yield* Frame.batch([
      { to: at("a1"), value: 1n },
      { to: at("a2"), data: "0x1234" },
    ]);
    const transaction: FrameTx.Unsigned = {
      chainId: CHAIN,
      nonce: 7n,
      sender: me.address,
      proofs: [me],
      frames: [
        Frame.expiry(DateTime.makeUnsafe("2027-01-01T00:00:00Z")),
        Frame.verify(),
        ...batch,
        Frame.entryPoint({ target: at("a3") }),
      ].map((frame) => ({ ...frame, gas: frame.gas ?? gas })),
      maxFee: 10n ** 15n,
      maxPriorityFeePerGas: 10n ** 9n,
    };
    return transaction;
  });

  it.effect("is read back as it was signed, and has one hash before and after", () =>
    Effect.gen(function* () {
      const transaction = yield* made;
      const signed = yield* FrameTx.sign(transaction);
      const raw = ok(FrameTx.encode(signed));
      assert.isTrue(raw.startsWith("0x06"));
      assert.deepStrictEqual(ok(FrameTx.decode(raw)), signed);
      assert.strictEqual(ok(FrameTx.hash(transaction)), ok(FrameTx.hash(signed)));
      assert.strictEqual(FrameTx.maxGas(transaction), FrameTx.maxGas(signed));
    }),
  );

  it.effect("its frames are what the text says", () =>
    Effect.gen(function* () {
      const [expiry, verify, first, second, entry] = (yield* made).frames;
      assert.deepInclude(expiry, {
        mode: "verify",
        approves: "nothing",
        target: Address.makeUnsafe("0x81413f0cf12e9b6a49b1d0439e081c577d57ffff"),
        data: "0x000000006b36ec80",
      });
      assert.deepInclude(verify, { mode: "verify", approves: "both", data: "0x" });
      // a batch is said by every frame of it but the last
      assert.deepInclude(first, { mode: "sender", atomic: true, value: 1n });
      assert.deepInclude(second, { mode: "sender", atomic: false, data: "0x1234" });
      assert.deepInclude(entry, { mode: "default", atomic: false, target: at("a3") });
    }),
  );

  it.effect("the hash changes with every field but the proof", () =>
    Effect.gen(function* () {
      const signed = yield* FrameTx.sign(yield* made);
      const hash = (transaction: FrameTx.Signed) => ok(FrameTx.hash(transaction));
      const [proof] = signed.proofs;
      const others: ReadonlyArray<FrameTx.Signed> = [
        { ...signed, chainId: 1 },
        { ...signed, nonce: 8n },
        { ...signed, maxFee: 1n },
        { ...signed, maxPriorityFeePerGas: 1n },
        { ...signed, frames: signed.frames.slice(1) },
        { ...signed, proofs: [{ ...proof!, gas: 3_101n }] },
        { ...signed, proofs: [{ ...proof!, message: 40 }] },
        { ...signed, blobVersionedHashes: [`0x01${"00".repeat(31)}`] },
      ];
      const all = [signed, ...others].map(hash);
      assert.strictEqual(new Set(all).size, all.length);
      const again = { ...signed, proofs: [{ ...proof!, proof: `0x${"11".repeat(65)}` as const }] };
      assert.strictEqual(hash(again), hash(signed));
    }),
  );

  it.effect(
    "the proof of a key is its signature of the hash, 65 bytes, and its limit is exact",
    () =>
      Effect.gen(function* () {
        const transaction = yield* made;
        const { proofs } = yield* FrameTx.sign(transaction);
        const { r, s, yParity } = yield* Effect.promise(() =>
          alice.viem.sign({ hash: ok(FrameTx.hash(transaction)) }),
        ).pipe(
          Effect.map((raw) => ({
            r: raw.slice(2, 66),
            s: raw.slice(66, 130),
            yParity: Number.parseInt(raw.slice(130), 16) - 27,
          })),
        );
        assert.strictEqual(proofs.length, 1);
        const { proof, gas, verifier } = proofs[0]!;
        assert.strictEqual(verifier, "0x00000000000000000000000000000000000081a1");
        assert.strictEqual(gas, 3_100n);
        assert.lengthOf(proof, 2 + 65 * 2);
        assert.include(proof, r);
        assert.include(proof, s);
        assert.strictEqual(Number.parseInt(proof.slice(2, 4), 16) % 2, yParity);
      }),
  );
});

describe("FrameTx.maxGas", () => {
  it("is what geth gives as the gas of the transaction, less what its first cost still was then", () => {
    const { gas } = geth.transaction as unknown as { readonly gas: string };
    // 12,000 on the network of the image, and 9,000 in the text
    assert.strictEqual(
      FrameTx.maxGas(ok(FrameTx.decode(geth.raw as Hex.Hex))) + 3_000n,
      BigInt(gas),
    );
  });
});
