import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Address, Blob, RpcError, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { first, second, sidecarOf } from "../fixtures/blobs.ts";
import { simple7702 } from "../fixtures/delegates.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { Alice, alice, bob } from "../signer/local/kit.ts";
import { quickly } from "../tx/kit.ts";
import { NEEDS_A_BLOB } from "./kit.ts";

const pay = { to: bob.address, value: 1n };
const options = { from: alice.address };
const contract = Address.makeUnsafe(`0x${"cc".repeat(20)}`);

/** A node whose blob fee is `fee`, or that says it has none. It does the rest as it did. */
const chargingForBlobs = (fee: bigint | null) =>
  Effect.updateService(Transport.Transport, (inner) =>
    Transport.Transport.of({
      request: (method, params) =>
        method !== "eth_blobBaseFee"
          ? inner.request(method, params)
          : fee === null
            ? Effect.fail(RpcError.fromWire({ code: -32601, message: "no such method" }))
            : Effect.succeed(`0x${fee.toString(16)}`),
    }),
  );

anvil("the estimate of a transaction that carries blobs", (it) => {
  it.effect("counts the gas of the blobs, and its fields send them", () =>
    Effect.gen(function* () {
      const sidecar = yield* sidecarOf(first, second);
      const counter = Counting.make();
      const estimate = Tx.estimate(pay, { ...options, fields: { sidecar } });
      const { fee, maxFee, fields } = yield* estimate.pipe(counter.provide, chargingForBlobs(50n));
      const [{ gas, maxFeePerGas, maxPriorityFeePerGas, ...rest }] = fields;
      assert.deepStrictEqual(rest, {
        sidecar,
        blobVersionedHashes: sidecar.versionedHashes,
        maxFeePerBlobGas: 100n,
      });
      const block = yield* Eth.getBlockByNumber("latest", false);
      const blobs = 2n * Blob.gasPerBlob;
      assert.strictEqual(fee, gas * (block!.baseFeePerGas! + maxPriorityFeePerGas!) + blobs * 50n);
      assert.strictEqual(maxFee, gas * maxFeePerGas! + blobs * 100n);

      // as a submit fills them, and the send with them carries the blobs
      const [set] = (yield* estimate).fields;
      const pending = yield* Tx.submit(pay, { fields: { sidecar } });
      const [sent] = pending._tag === "Transactions" ? pending.fields! : [];
      const { nonce: _, ...filled } = sent!;
      yield* Tx.wait(pending);
      const { sidecar: carried, ...same } = set;
      assert.deepStrictEqual([same, carried], [filled, sidecar]);
      const receipt = yield* Tx.send(pay, { fields: set });
      assert.deepStrictEqual([receipt.type, receipt.blobGasUsed], ["eip4844", blobs]);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("asks the blob fee once, and keeps a cap that was set", () =>
    Effect.gen(function* () {
      const sidecar = yield* sidecarOf(first);
      const blobFeeOf = (maxFeePerBlobGas: bigint | undefined, now: bigint | null) =>
        Effect.gen(function* () {
          const counter = Counting.make();
          const set = { gas: 21_000n, maxFeePerGas: 0n, maxPriorityFeePerGas: 0n };
          const cost = yield* Tx.estimate(pay, {
            ...options,
            fields: {
              ...set,
              sidecar,
              ...(maxFeePerBlobGas !== undefined && { maxFeePerBlobGas }),
            },
          }).pipe(chargingForBlobs(now), counter.provide);
          return [
            cost.fee / Blob.gasPerBlob,
            cost.maxFee / Blob.gasPerBlob,
            cost.fields[0].maxFeePerBlobGas,
          ];
        });
      assert.deepStrictEqual(yield* blobFeeOf(undefined, 7n), [7n, 14n, 14n]);
      assert.deepStrictEqual(yield* blobFeeOf(30n, 7n), [7n, 30n, 30n]);
      // it is not sent above its cap, and a node that does not say leaves the cap
      assert.deepStrictEqual(yield* blobFeeOf(5n, 7n), [5n, 5n, 5n]);
      assert.deepStrictEqual(yield* blobFeeOf(30n, null), [30n, 30n, 30n]);

      const counter = Counting.make();
      yield* Tx.estimate(pay, { ...options, fields: { sidecar } }).pipe(counter.provide);
      assert.strictEqual(counter.count("eth_blobBaseFee"), 1);
    }).pipe(quickly),
  );

  it.effect(
    "measures the call with the names of its blobs, for an account that cannot pay too",
    () =>
      Effect.gen(function* () {
        yield* Anvil.setCode(contract, NEEDS_A_BLOB);
        const sidecar = yield* sidecarOf(first);
        const poor = { from: Address.makeUnsafe(`0x${"9d".repeat(20)}`) };
        const calls = [pay, { to: contract }];
        const cost = yield* Tx.estimate(calls, { ...poor, fields: [{}, { sidecar }] });
        assert.deepStrictEqual(
          cost.fields.map(({ sidecar }) => sidecar),
          [undefined, sidecar],
        );
        const alone = yield* Tx.estimate({ to: contract }, { ...poor, fields: { sidecar } });
        assert.strictEqual(alone.fields[0].sidecar, sidecar);
      }).pipe(quickly),
  );

  it.effect("refuses what a send refuses, with its words", () =>
    Effect.gen(function* () {
      const sidecar = yield* sidecarOf(first);
      const { blobs, proofs } = sidecar;
      const other = yield* sidecarOf(second);
      const creation = { data: "0x6001" } as const;
      for (const [call, fields] of [
        [creation, { sidecar }],
        [pay, { sidecar, gasPrice: 1n }],
        [pay, { sidecar, type: "eip1559" }],
        [pay, { sidecar, blobVersionedHashes: other.versionedHashes }],
        [pay, { blobVersionedHashes: sidecar.versionedHashes }],
        [pay, { type: "eip4844" }],
        [pay, { sidecar: new Blob.Sidecar({ blobs, proofs, commitments: [] }) }],
      ] as const) {
        const counter = Counting.make();
        const priced = yield* Effect.flip(
          Tx.estimate(call, { ...options, fields }).pipe(counter.provide),
        );
        const sent = yield* Effect.flip(Tx.submit(call, { fields }));
        assert(priced._tag === "TxUnsupported" && sent._tag === "TxUnsupported");
        assert.deepStrictEqual(
          [priced.reason._tag, priced.message],
          [sent.reason._tag, sent.message],
        );
        assert.lengthOf(counter.requests, 0);
      }
      const delegating = yield* Effect.flip(
        Tx.estimate(pay, { ...options, fields: { sidecar } }).pipe(Tx.delegate(simple7702.address)),
      );
      assert(delegating._tag === "TxUnsupported");
      assert.include(delegating.message, "and not both");

      const noFee = yield* Effect.flip(
        Tx.estimate(pay, { ...options, fields: { sidecar } }).pipe(chargingForBlobs(null)),
      );
      assert(noFee._tag === "TxUnsupported");
      assert.include(noFee.message, "set maxFeePerBlobGas");
    }).pipe(Effect.provide(Alice), quickly),
  );
});
