import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Layer, Result, Scope } from "effect";
import { sidecarsToVersionedHashes, toBlobSidecars } from "viem";
import { Blob, type Hash, Hex, Transaction } from "../../src/index.ts";
import { blobOf, first, library, Recorded, second, sidecarOf } from "../fixtures/blobs.ts";
import { alice } from "../signer/local/kit.ts";
import { sign } from "viem/accounts";

const parts = ({ blobs, commitments, proofs }: Blob.Sidecar) => ({ blobs, commitments, proofs });

describe("a sidecar", () => {
  it.effect("holds a commitment and 128 proofs for each blob, and names them", () =>
    Effect.gen(function* () {
      const blobs = [blobOf(first), blobOf(second)];
      const sidecar = yield* Blob.sidecar(blobs);
      assert.deepStrictEqual(sidecar.blobs, blobs);
      assert.deepStrictEqual(sidecar.commitments, [first.commitment, second.commitment]);
      assert.strictEqual(sidecar.proofs.length, 256);
      assert.strictEqual(
        sidecar.proofs.map((proof) => proof.slice(2)).join(""),
        first.proofs.slice(2) + second.proofs.slice(2),
      );
      // the names viem gives the same commitments
      const known = toBlobSidecars({
        blobs,
        commitments: [first.commitment, second.commitment],
        proofs: [`0x${"00".repeat(48)}`, `0x${"00".repeat(48)}`],
      });
      assert.deepStrictEqual(
        sidecar.versionedHashes,
        sidecarsToVersionedHashes({ sidecars: known }),
      );
      const commitment = Result.getOrThrow(Hex.toBytesResult(first.commitment));
      assert.strictEqual(Blob.versionedHash(commitment), sidecar.versionedHashes[0]);
    }).pipe(Effect.provide(Recorded)),
  );

  it.effect("is made again from its parts, as a program stores them", () =>
    Effect.gen(function* () {
      const sidecar = yield* sidecarOf(first);
      const stored = JSON.parse(JSON.stringify(sidecar));
      assert.deepStrictEqual(Object.keys(stored), ["blobs", "commitments", "proofs"]);
      const again = new Blob.Sidecar(stored);
      assert.deepStrictEqual(parts(again), parts(sidecar));
      assert.deepStrictEqual(again.versionedHashes, sidecar.versionedHashes);
    }),
  );

  it.effect("is of these names, in this order, whatever their case", () =>
    Effect.gen(function* () {
      const sidecar = yield* sidecarOf(first, second);
      const [one, two] = sidecar.versionedHashes as [Hash.Hash, Hash.Hash];
      const upper = `0x${one.slice(2).toUpperCase()}` as Hash.Hash;
      assert.deepStrictEqual(
        [[one, two], [upper, two], [two, one], [one], []].map((names) => sidecar.isOf(names)),
        [true, true, false, false, false],
      );
    }),
  );

  const failing = <E>(library: Partial<Blob.KzgLibrary>, blobs = [blobOf(first)]) =>
    Effect.flip(Blob.sidecar(blobs)).pipe(
      Effect.provide(
        Blob.kzg(Effect.succeed({ ...recorded, ...library }) as Effect.Effect<Blob.KzgLibrary, E>),
      ),
    );
  const recorded = library;

  it.effect("is of 1 to 6 blobs, each of 128 kB", () =>
    Effect.gen(function* () {
      const blob = blobOf(first);
      const none = yield* failing({}, []);
      const seven = yield* failing(
        {},
        Array.from({ length: 7 }, () => blob),
      );
      const short = yield* failing({}, [blob, "0x00"]);
      assert.deepStrictEqual(
        [none, seven, short].map((error) => ("reason" in error ? error.reason : error)),
        ["InvalidSidecar", "InvalidSidecar", "InvalidBlob"],
      );
      assert.strictEqual(seven.message, "A transaction carries from 1 to 6 blobs, and these are 7");
      assert.include(short.message, "blobs[1] is not 131072 bytes of hex");
    }),
  );

  it.effect("fails when the library throws, or gives what no node takes", () =>
    Effect.gen(function* () {
      const thrown = yield* failing({
        commitment: () => {
          throw new Error("bad setup");
        },
      });
      // the one proof of a blob, as nodes took it before Osaka
      const single = yield* failing({ proofs: () => [new Uint8Array(48)] });
      const long = yield* failing({ commitment: () => new Uint8Array(49) });
      for (const error of [thrown, single, long]) {
        assert.strictEqual(error instanceof Blob.Error && error.reason, "Kzg");
      }
      assert.strictEqual(thrown.message, "The KZG library failed: bad setup");
      assert.include(
        single.message,
        "it gave 1 proofs, and nodes take the 128 cell proofs of a blob",
      );
    }),
  );

  it.effect("says the one thing that is wrong with what the library gives", () =>
    Effect.gen(function* () {
      const point = new Uint8Array(48);
      const proofs = Array.from({ length: 128 }, () => point);
      const cases: ReadonlyArray<readonly [library: object, message: string]> = [
        [
          { commitment: () => new Uint8Array(47) },
          "the commitment has 47 bytes, and nodes take 48",
        ],
        [{ commitment: () => first.commitment }, "the commitment is no Uint8Array"],
        [{ commitment: async () => point }, "the commitment is a promise"],
        [{ proofs: () => [...proofs.slice(1), new Uint8Array(96)] }, "proofs[127] has 96 bytes"],
        [{ proofs: () => proofs.map(() => first.commitment) }, "proofs[0] is no Uint8Array"],
        [{ proofs: async () => proofs }, "what it gave for proofs is a promise"],
        [{ proofs: () => [[point], proofs] }, "it gave 2 proofs"],
        [{ proofs: () => ({ proofs }) }, "it gave no list of proofs"],
      ];
      for (const [library, message] of cases) {
        const error = yield* failing(library);
        assert.strictEqual(error instanceof Blob.Error && error.reason, "Kzg", message);
        assert.isTrue(
          error.message.startsWith(`The KZG library failed: ${message}`),
          error.message,
        );
      }
    }),
  );

  it.effect("the library is loaded with the layer, and released with it", () =>
    Effect.gen(function* () {
      const events: Array<string> = [];
      const load = Effect.acquireRelease(
        Effect.sync(() => {
          events.push("loaded");
          return library;
        }),
        () => Effect.sync(() => events.push("released")),
      );
      const scope = yield* Scope.make();
      const context = yield* Layer.buildWithScope(Blob.kzg(load), scope);
      const make = Blob.sidecar([blobOf(first)]).pipe(Effect.provideContext(context));
      yield* make;
      yield* make;
      assert.deepStrictEqual(events, ["loaded"]);
      yield* Scope.close(scope, Exit.void);
      assert.deepStrictEqual(events, ["loaded", "released"]);
    }),
  );

  it.effect("lets other fibers run between two steps", () =>
    Effect.gen(function* () {
      const steps: Array<string> = [];
      const slow = Blob.kzg(
        Effect.succeed({
          commitment: (blob: Uint8Array) => (steps.push("commitment"), library.commitment(blob)),
          proofs: (blob: Uint8Array) => (steps.push("proofs"), library.proofs(blob)),
        }),
      );
      const making = yield* Effect.forkChild(
        Blob.sidecar([blobOf(first)]).pipe(Effect.provide(slow)),
      );
      const other = yield* Effect.forkChild(Effect.sync(() => steps.push("other")));
      yield* Fiber.join(making);
      yield* Fiber.join(other);
      assert.isBelow(steps.indexOf("other"), steps.indexOf("proofs"));
    }),
  );
});

describe("the bytes a node takes", () => {
  /** A transaction with these blobs, signed elsewhere. */
  const signed = Effect.fnUntraced(function* (sidecar: Blob.Sidecar) {
    const transaction: Transaction.Unsigned = {
      chainId: 1,
      nonce: 7,
      to: alice.address,
      value: 1n,
      data: "0x",
      gas: 21_000n,
      // the deepest lists of a transaction are the keys of an entry
      accessList: [{ address: alice.address, storageKeys: [`0x${"01".repeat(32)}`] }],
      maxFeePerGas: 2n,
      maxPriorityFeePerGas: 1n,
      maxFeePerBlobGas: 3n,
      blobVersionedHashes: sidecar.versionedHashes,
    };
    const digest = yield* Transaction.digest(transaction);
    const { r, s, yParity } = yield* Effect.promise(() =>
      sign({ hash: digest, privateKey: alice.hex }),
    );
    const signature = { r: BigInt(r), s: BigInt(s), yParity: yParity as 0 | 1 };
    return { transaction, raw: yield* Transaction.serialize(transaction, signature) };
  });

  it.effect("are the signed transaction with its blobs, and come apart again", () =>
    Effect.gen(function* () {
      const sidecar = yield* sidecarOf(first, second);
      const { raw, transaction } = yield* signed(sidecar);
      const whole = yield* Blob.attach(raw, sidecar);
      // more than two blobs, their proofs, and what the lists take
      assert.isAbove(whole.length, 2 * (2 * 131_072 + 256 * 48));
      assert.isTrue(whole.startsWith("0x03"));
      // they are no transaction, and the failure says what to do with them
      const error = yield* Effect.flip(Transaction.parse(whole));
      assert.strictEqual(error.reason, "InvalidBytes");
      assert.include(error.message, "with its blobs beside it, as a node takes it: Blob.detach");
      const apart = yield* Blob.detach(whole);
      assert.strictEqual(apart.raw, raw);
      assert.isTrue(apart.sidecar instanceof Blob.Sidecar);
      assert.deepStrictEqual(parts(apart.sidecar), parts(sidecar));
      const read = yield* Transaction.parse(apart.raw);
      assert.deepStrictEqual(read.transaction.blobVersionedHashes, transaction.blobVersionedHashes);
    }),
  );

  it.effect("are not put together for other blobs, nor of what is not signed", () =>
    Effect.gen(function* () {
      const [one, other] = yield* Effect.all([sidecarOf(first), sidecarOf(second)]);
      const { raw, transaction } = yield* signed(one);
      const unsigned = yield* Transaction.serialize(transaction);
      const broken = new Blob.Sidecar({ ...parts(one), proofs: one.proofs.slice(0, 1) });
      const legacy = yield* Transaction.serialize({
        chainId: 1,
        nonce: 0,
        gas: 21_000n,
        gasPrice: 1n,
        to: alice.address,
        value: 0n,
        data: "0x",
      });
      const errors = yield* Effect.all(
        (
          [
            [raw, other],
            [raw, broken],
            [unsigned, one],
            [legacy, one],
            ["0x", one],
            ["blob" as Hex.Hex, one],
            [`${raw}00`, one],
            [yield* Blob.attach(raw, one), one],
          ] as ReadonlyArray<readonly [Hex.Hex, Blob.Sidecar]>
        ).map(([raw, sidecar]) => Effect.flip(Blob.attach(raw, sidecar))),
      );
      assert.deepStrictEqual(
        errors.map(({ reason }) => reason),
        [
          "InvalidSidecar",
          "InvalidSidecar",
          "InvalidBytes",
          "InvalidBytes",
          "InvalidBytes",
          "InvalidBytes",
          "InvalidBytes",
          "InvalidBytes",
        ],
      );
      assert.strictEqual(
        errors[0]!.message,
        "The transaction is signed for other blobs than these",
      );
      assert.include(errors[1]!.message, "1 commitments and 1 proofs for 1 blobs");
      assert.include(errors[2]!.message, "is not signed");
    }),
  );

  it.effect("are of the form nodes take now: others are not read, and say why", () =>
    Effect.gen(function* () {
      const sidecar = yield* sidecarOf(first);
      const { raw } = yield* signed(sidecar);
      const { Rlp, bytes } = yield* Effect.promise(async () => ({
        Rlp: await import("../../src/crypto/Rlp.ts"),
        bytes: (hex: Hex.Hex) => Result.getOrThrow(Hex.toBytesResult(hex)),
      }));
      const body = Result.getOrThrow(Rlp.decode(bytes(raw).subarray(1)));
      const list = (hexes: ReadonlyArray<Hex.Hex>) => hexes.map(bytes);
      const beside = [list(sidecar.blobs), list(sidecar.commitments), list(sidecar.proofs)];
      const written = (items: ReadonlyArray<unknown>) =>
        Hex.fromBytes(Rlp.encode(items as Parameters<typeof Rlp.encode>[0], Uint8Array.of(3)));
      const [blobs, commitments, proofs] = beside;
      const errors = yield* Effect.forEach(
        [
          raw,
          // one proof for each blob, the form of EIP-4844
          written([body, blobs, commitments, proofs!.slice(0, 1)]),
          written([body, Uint8Array.of(2), blobs, commitments, proofs]),
          written([body, Uint8Array.of(1), blobs, commitments]),
          written([body, Uint8Array.of(1), blobs, commitments, proofs, []]),
          written([body, Uint8Array.of(1), blobs, commitments, proofs!.slice(1)]),
          written([body, Uint8Array.of(1), blobs, [[]], proofs]),
          "0x03",
        ] as ReadonlyArray<Hex.Hex>,
        (raw) => Effect.flip(Blob.detach(raw)),
      );
      assert.deepStrictEqual(
        errors.map(({ reason }) => reason),
        [
          "InvalidBytes",
          "InvalidBytes",
          "InvalidBytes",
          "InvalidBytes",
          "InvalidBytes",
          "InvalidSidecar",
          "InvalidSidecar",
          "InvalidBytes",
        ],
      );
      assert.include(errors[0]!.message, "no blobs are beside it");
      assert.include(errors[1]!.message, "the form nodes took before Osaka");
      assert.include(errors[2]!.message, "the only one that is read: 0x02");
      // and the right one is what `attach` writes
      const whole = written([body, Uint8Array.of(1), ...beside]);
      assert.strictEqual(whole, yield* Blob.attach(raw, sidecar));
    }),
  );

  it.effect("are refused when their lists nest deeper than a stack goes", () =>
    Effect.gen(function* () {
      /** A list of what was written, whose size is said in two bytes. */
      const list = (...items: ReadonlyArray<Uint8Array>) => {
        const size = items.reduce((sum, { length }) => sum + length, 0);
        return [Uint8Array.of(0xf9, size >> 8, size & 0xff), ...items];
      };
      const joined = (parts: ReadonlyArray<Uint8Array>) =>
        Uint8Array.from(parts.flatMap((part) => [...part]));
      const [levels, held] = [10_000, 256];
      // the innermost holds 256 bytes, so that each level takes the same three
      const heads = Array.from({ length: levels }, (_, level) => {
        const size = held + 3 * (levels - 1 - level);
        return Uint8Array.of(0xf9, size >> 8, size & 0xff);
      });
      const deep = joined([...heads, new Uint8Array(held)]);
      const none = Uint8Array.of(0xc0);
      const raw = Hex.fromBytes(
        joined([Uint8Array.of(3), ...list(deep, Uint8Array.of(1), none, none, none)]),
      );
      const result = Blob.detachResult(raw);
      const errors = [
        yield* Effect.flip(Blob.detach(raw)),
        Result.isFailure(result) ? result.failure : undefined,
      ];
      for (const error of errors) {
        assert.strictEqual(error?.reason, "InvalidBytes");
        assert.include(error?.message, "their lists nest more than 4 deep");
      }
      // a signer of one's own gives a sidecar the bytes it signed
      const attached = (yield* sidecarOf(first)).attach(joined([Uint8Array.of(3), deep]));
      assert.isTrue(Result.isFailure(attached));
    }),
  );
});
