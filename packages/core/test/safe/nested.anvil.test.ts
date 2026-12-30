/**
 * Two transactions of a real Safe in one transaction of the chain: the first one executes the next. The
 * inner one leaves its log first, so nobody can tell by counting logs which of them had which nonce.
 */
import { assert } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Address, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Safe, SafeApp, SafeQueue } from "../../src/safe.ts";
import { make } from "../../src/safe/app/messages.ts";
import { handleOf } from "../../src/safe/handle.ts";
import { anvil } from "../harness/anvil.ts";
import * as Safes from "../harness/safes.ts";
import { around, Refusal, SITE } from "./around.ts";
import { alice, as, bytesOf, nobody } from "./owners.ts";

/** A transaction whose call fails, and which succeeds all the same: it has gas of its own to spend. */
const failing = Effect.fnUntraced(function* (safe: Address.Address, nonce: number) {
  const prepared = yield* Safe.prepare(safe, [{ to: safe, data: "0xffffffff" }], { nonce });
  const fields = { ...prepared.fields, safeTxGas: 50_000n };
  return yield* Safe.sign({
    ...prepared,
    fields,
    safeTxHash: yield* Safe.hash({ ...prepared, fields }),
  });
});

/** Safe{Wallet} whose service has not seen this one run yet, over the node of the test. */
const waitingFor = Effect.fnUntraced(function* (one: Safe.Transaction) {
  const { request } = yield* Transport.Transport;
  const run = Effect.runPromiseWith(yield* Effect.context<never>());
  const owner = { value: Address.checksum(alice.address) };
  const page = around(SITE, {
    getSafeInfo: () => ({ safeAddress: Address.checksum(one.safe), chainId: one.chainId }),
    getTxBySafeTxHash: () => ({
      txStatus: "CANCELLED",
      detailedExecutionInfo: {
        safeTxHash: one.safeTxHash,
        nonce: one.fields.nonce,
        confirmationsRequired: 1,
        confirmations: [{ signer: owner }],
        signers: [owner],
      },
    }),
    rpcCall: ({ call, params }) =>
      run(request(call, params)).catch(() => {
        throw new Refusal("Request failed");
      }),
  });
  return Layer.effect(SafeApp.SafeApp)(make(page));
});

anvil("a transaction of a Safe that executes the next one", (it) => {
  it.effect.each(Safes.versions)("is executed, and so is the next one: %s", (version) =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ version, owners: [alice.address] });
      const next = yield* Safe.sign(yield* Safe.prepare(safe, [{ to: nobody }], { nonce: 1 }));
      const { fields } = next;
      const execution = Safe.Contract(safe).execTransaction(
        fields.to,
        fields.value,
        fields.data,
        0,
        fields.safeTxGas,
        fields.baseGas,
        fields.gasPrice,
        fields.gasToken,
        fields.refundReceiver,
        next.confirmations[0]!.signature,
      );
      const first = yield* Safe.sign(yield* Safe.prepare(safe, [{ to: nobody }, execution]));
      const [receipt] = yield* Tx.wait(yield* Safe.execute(first));
      yield* Anvil.mine(12);
      for (const one of [first, next]) {
        const { chainId, safeTxHash: id } = one;
        const pending: Tx.Handle = { _tag: "Handle", kind: "wallet", id, chainId, from: safe };
        const app = yield* waitingFor(one);
        const status = yield* Effect.provide(SafeApp.status(pending), app);
        assert.deepInclude(status, { _tag: "Executed", hash: receipt!.transactionHash });
      }
    }).pipe(as(alice)),
  );

  it.effect.each(Safes.versions)(
    "is what it did itself when its nonce moved, and not what ran inside it: %s",
    (version) =>
      Effect.gen(function* () {
        const { safe } = yield* Safes.make({ version, owners: [alice.address] });
        const inner = yield* failing(safe, 2);
        const inside = { to: safe, data: yield* bytesOf(inner) };
        // made for the nonce 0, and sending it is the approval
        const outer = yield* Safe.prepare(safe, [{ to: nobody, value: 7n }, inside]);
        // another one takes that nonce before it is in a block
        const before = yield* Safe.sign(yield* Safe.prepare(safe, [{ to: nobody }]));
        yield* Tx.wait(yield* Safe.execute(before));
        const moved = yield* Safe.prepare(safe, [{ to: nobody, value: 7n }, inside], { nonce: 1 });
        const [receipt] = yield* Tx.wait(yield* Safe.execute(moved, { approve: true }));
        assert.strictEqual(yield* Eth.getBalance(nobody, "latest"), 7n);

        const hash = receipt!.transactionHash;
        const { chainId } = outer;
        const sent: Tx.Transactions = {
          _tag: "Transactions",
          hashes: [hash],
          from: alice.address,
          chainId,
        };
        const status = yield* Safe.status(handleOf(outer, sent));
        assert.deepInclude(status, { _tag: "Executed", hash });
        assert.deepInclude(yield* Safe.status(yield* Safe.propose(inner)), {
          _tag: "Failed",
          hash,
        });
      }).pipe(as(alice), Effect.provide(SafeQueue.memory)),
  );
});
