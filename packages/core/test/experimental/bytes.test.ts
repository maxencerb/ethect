import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Result } from "effect";
import * as Rlp from "../../src/crypto/Rlp.ts";
import { Frame, FrameTx, Prover } from "../../src/experimental.ts";
import { Address, Hex } from "../../src/index.ts";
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
      const transaction = ok(FrameTx.parseResult(rawTransaction));
      assert.strictEqual(ok(FrameTx.serializeResult(transaction)), rawTransaction);
      assert.strictEqual(ok(FrameTx.hashResult(transaction)), txHash);
    },
  );

  it.each(published.filter(({ name }) => refused.includes(name)))(
    "$name, which is no transaction, is refused",
    ({ rawTransaction }) => {
      const read = FrameTx.parseResult(rawTransaction);
      assert.isTrue(Result.isFailure(read));
    },
  );

  it("a proof of the hash says how much of it is signed, and one of other bytes says which", () => {
    const { proofs } = ok(
      FrameTx.parseResult(
        published.find(({ name }) => name === "mixed-signatures")!.rawTransaction,
      ),
    );
    assert.deepStrictEqual(
      proofs.map(({ message }) => message),
      [32, 40],
    );
    const mixed = ok(
      FrameTx.parseResult(published.find(({ name }) => name === "mixed")!.rawTransaction),
    );
    assert.strictEqual(mixed.proofs[0]!.message, 32);
    assert.isString(mixed.proofs[1]!.message);
  });
});

describe("FrameTx.parse", () => {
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
    const read = FrameTx.parseResult(bytes as Hex.Hex);
    assert.isTrue(Result.isFailure(read) && read.failure._tag === "FrameTxInvalid");
  });

  it("never throws, whichever byte is changed: it fails, or gives what is written back", () => {
    const digits = raw.slice(2);
    for (let index = 0; index < digits.length; index += 2) {
      for (const byte of ["00", "7f", "80", "b8", "c0", "ff"]) {
        const changed = `0x${digits.slice(0, index)}${byte}${digits.slice(index + 2)}` as Hex.Hex;
        const read = FrameTx.parseResult(changed);
        if (Result.isSuccess(read))
          assert.strictEqual(ok(FrameTx.serializeResult(read.success)), changed);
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
      const raw = ok(FrameTx.serializeResult(signed));
      assert.isTrue(raw.startsWith("0x06"));
      assert.deepStrictEqual(ok(FrameTx.parseResult(raw)), signed);
      assert.strictEqual(ok(FrameTx.hashResult(transaction)), ok(FrameTx.hashResult(signed)));
      assert.strictEqual(FrameTx.maxGas(transaction), FrameTx.maxGas(signed));
    }),
  );

  it.effect("the flag of a proof that is left out is one no frame may have", () =>
    Effect.gen(function* () {
      const raw = ok(FrameTx.serializeResult(yield* FrameTx.sign(yield* made)));
      const fields = ok(Rlp.decode(ok(Hex.toBytesResult(raw)).slice(1))) as Array<any>;
      // the proof, the expiry, the check, the two calls, and the call of the entry point
      const frames = fields[4] as ReadonlyArray<[mode: Uint8Array, flags: Uint8Array]>;
      assert.lengthOf(frames, 6);
      for (const [index, frame] of frames.entries()) {
        const [, flags] = frame;
        frame[1] = Uint8Array.of((flags[0] ?? 0) | 0x40);
        const read = FrameTx.parseResult(Hex.fromBytes(Rlp.encode(fields, Uint8Array.of(0x06))));
        assert.isTrue(Result.isFailure(read), `the frame at ${index}`);
        frame[1] = flags;
      }
      assert.strictEqual(Hex.fromBytes(Rlp.encode(fields, Uint8Array.of(0x06))), raw);
    }),
  );

  it.effect("a message of 33 zeros is a message: the sizes of a hash alone stand for it", () =>
    Effect.gen(function* () {
      const raw = ok(FrameTx.serializeResult(yield* FrameTx.sign(yield* made)));
      const fields = ok(Rlp.decode(ok(Hex.toBytesResult(raw)).slice(1))) as Array<any>;
      const proof = fields[4][0] as Array<Uint8Array>;
      const data = proof[5]!;
      const key = data.slice(2, 2 + data[0]!);
      const rest = data.slice(2 + data[0]! + data[1]!);
      for (const [size, message] of [
        [32, 32],
        [40, 40],
        [33, `0x${"00".repeat(33)}`],
      ] as const) {
        proof[5] = Uint8Array.of(key.length, size, ...key, ...new Uint8Array(size), ...rest);
        const read = ok(
          FrameTx.parseResult(Hex.fromBytes(Rlp.encode(fields, Uint8Array.of(0x06)))),
        ) as FrameTx.Signed;
        assert.strictEqual(read.proofs[0]!.message, message);
      }
    }),
  );

  it.effect("a proof with no verifier is checked by the account that sends", () =>
    Effect.gen(function* () {
      const signed = yield* FrameTx.sign(yield* made);
      const [{ verifier, ...proof }] = signed.proofs as readonly [FrameTx.Proof];
      const own: FrameTx.Signed = { ...signed, proofs: [proof] };
      const raw = ok(FrameTx.serializeResult(own));
      assert.deepStrictEqual(ok(FrameTx.parseResult(raw)), own);
      assert.isDefined(verifier);
      assert.lengthOf(raw, ok(FrameTx.serializeResult(signed)).length - 2 * 20);
      assert.notStrictEqual(ok(FrameTx.hashResult(own)), ok(FrameTx.hashResult(signed)));
    }),
  );

  it("an expiry with a part of a second ends at the second before", () => {
    const expiry = (at: string) => Frame.expiry(DateTime.makeUnsafe(at)).data;
    assert.strictEqual(expiry("2027-01-01T00:00:00.999Z"), expiry("2027-01-01T00:00:00Z"));
  });

  it("who pays for another has room for the account it makes, and nobody else has", () => {
    const state = (approves: "payment" | "execution" | "both") =>
      Frame.verify({ approves }).gas!.state;
    // 120 bytes of state, at 1,530 gas each
    assert.deepStrictEqual(
      [state("payment"), state("execution"), state("both")],
      [183_600n, 0n, 0n],
    );
  });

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

  it.effect("each effect gives what its `Result` holds", () =>
    Effect.gen(function* () {
      const signed = yield* FrameTx.sign(yield* made);
      const raw = yield* FrameTx.serialize(signed);
      assert.strictEqual(raw, ok(FrameTx.serializeResult(signed)));
      assert.deepStrictEqual(yield* FrameTx.parse(raw), signed);
      assert.strictEqual(yield* FrameTx.hash(signed), ok(FrameTx.hashResult(signed)));
      assert.strictEqual(yield* FrameTx.check(signed), signed);
    }),
  );

  it.effect("and fails with what it holds", () =>
    Effect.gen(function* () {
      const signed = yield* FrameTx.sign(yield* made);
      const wrong = { ...signed, nonce: 2n ** 64n };
      for (const failed of [
        FrameTx.serialize(wrong),
        FrameTx.hash(wrong),
        FrameTx.check(wrong),
        FrameTx.parse("0x02"),
        FrameTx.parse("0x6"),
      ]) {
        assert.instanceOf(
          yield* Effect.flip<unknown, FrameTx.Invalid, never>(failed),
          FrameTx.Invalid,
        );
      }
    }),
  );

  it.effect("the hash changes with every field but the proof", () =>
    Effect.gen(function* () {
      const signed = yield* FrameTx.sign(yield* made);
      const hash = (transaction: FrameTx.Signed) => ok(FrameTx.hashResult(transaction));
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
          alice.viem.sign({ hash: ok(FrameTx.hashResult(transaction)) }),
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
  const me = Effect.runSync(Prover.privateKey(key));
  const none = { execution: 0n, state: 0n };
  const call: Frame.Frame = {
    mode: "sender",
    target: at("a1"),
    approves: "nothing",
    atomic: false,
    value: 0n,
    data: "0x",
    gas: none,
  };
  const max = (frame: Partial<Frame.Frame>, proofs: ReadonlyArray<Prover.Prover> = []) =>
    FrameTx.maxGas({
      chainId: CHAIN,
      nonce: 0n,
      sender: me.address,
      proofs,
      frames: [{ ...call, ...frame }],
      maxFee: 0n,
      maxPriorityFeePerGas: 0n,
    });
  const data = (size: number) => `0x${"11".repeat(size)}` as const;

  it("counts 16 gas a byte of data and what runs, or 64 a byte of the frames, whichever is more", () => {
    // 27 bytes of its other fields, and 6 that say how long the data and the frame are
    assert.strictEqual(max({ data: data(1_000) }), 9_000n + 64n * 1_033n);
    const execution = 60_000n;
    assert.strictEqual(
      max({ data: data(1_000), gas: { execution, state: 5n } }),
      9_000n + 475n + 16_000n + execution + 5n,
    );
  });

  it("counts 48 a byte of a proof a verifier of the protocol checks, and 64 of any other", () => {
    const long: Prover.Prover = { ...me, length: 7_000, gas: 0n };
    const other = max({}, [{ ...long, verifier: at("81") }]);
    assert.strictEqual(other - max({}, [long]), 16n * 7_000n);
    const lean = "0x00000000000000000000000000000000000081a3" as Address.Address;
    assert.strictEqual(max({}, [{ ...long, verifier: lean }]), max({}, [long]));
  });

  it("counts 6,000 for ether sent to another account, and none for ether to itself", () => {
    const gas = { execution: 50_000n, state: 0n };
    const nothing = max({ gas });
    assert.strictEqual(max({ gas, value: 1n }) - nothing, 6_000n);
    assert.strictEqual(max({ gas, value: 1n, target: me.address }), nothing);
    assert.strictEqual(max({ gas, value: 1n, target: undefined }), nothing);
  });

  it("counts the flags of a later text: 0x80 takes a byte more than none", () => {
    const later = { data: data(1_000), flags: 0x80n };
    assert.strictEqual(max(later) - max({ data: data(1_000) }), 64n);
  });

  it("is what geth gives as the gas of the transaction, less what its first cost still was then", () => {
    const { gas } = geth.transaction as unknown as { readonly gas: string };
    // 12,000 on the network of the image, and 9,000 in the text
    assert.strictEqual(
      FrameTx.maxGas(ok(FrameTx.parseResult(geth.raw as Hex.Hex))) + 3_000n,
      BigInt(gas),
    );
  });
});
