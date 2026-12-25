/**
 * Two transactions of a real Safe in one transaction of the chain: the first one executes the next. The
 * inner one leaves its log first, so nobody can tell by counting logs which of them had which nonce.
 */
import { assert } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Address, Transport, Tx } from "../../src/index.ts";
import { Anvil } from "../../src/rpc.ts";
import { Safe, SafeApp } from "../../src/safe.ts";
import { make } from "../../src/safe/app/messages.ts";
import { anvil } from "../harness/anvil.ts";
import * as Safes from "../harness/safes.ts";
import { around, Refusal, SITE } from "./around.ts";
import { alice, as, nobody } from "./owners.ts";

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
});
