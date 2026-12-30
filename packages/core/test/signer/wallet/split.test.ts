import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Eip1193, Signer, Tx } from "../../../src/index.ts";
import * as MockChain from "../../harness/mockChain.ts";
import { alice, asked, bob, gives, HASH, on, paramsOf } from "./scripted.ts";

// A page whose node is its wallet, given for no chain: the wallet is asked for its chain each time,
// and its user can move it at any moment.

const receipt = {
  transactionHash: HASH,
  transactionIndex: "0x0",
  blockHash: `0x${"bb".repeat(32)}`,
  blockNumber: "0x5",
  from: alice,
  to: bob,
  cumulativeGasUsed: "0x5208",
  gasUsed: "0x5208",
  logs: [],
  logsBloom: "0x",
  status: "0x1",
};

describe("a wallet that refuses a batch, and is on another chain by then", () => {
  it.effect("is asked to go back, and pays on the chain of the plan", () =>
    Effect.gen(function* () {
      const paidOn: Array<number> = [];
      const { provider, state } = on(1, {
        eth_accounts: gives([alice]),
        eth_getCode: gives("0x"),
        eth_getTransactionReceipt: gives(receipt),
        eth_getBlockByNumber: gives(MockChain.blockOf(receipt)),
        wallet_getCapabilities: gives({ "0x1": { atomic: { status: "ready" } } }),
        wallet_sendCalls: () =>
          Effect.suspend(() => {
            state.chainId = 10;
            return Effect.fail({ code: 5750, message: "The user rejected the upgrade" });
          }),
        eth_sendTransaction: () =>
          Effect.sync(() => {
            paidOn.push(state.chainId);
            return HASH;
          }),
      });
      const receipts = yield* Tx.send([
        { to: bob, value: 1n },
        { to: bob, value: 2n },
      ]).pipe(Effect.provide([Signer.wallet(provider), Eip1193.layer(provider)]));
      assert.lengthOf(receipts, 2);
      assert.deepStrictEqual(paidOn, [1, 1]);
      assert.deepStrictEqual(paramsOf(provider, "wallet_switchEthereumChain"), [
        [{ chainId: "0x1" }],
      ]);
      assert.strictEqual(
        asked(provider).filter((method) => method === "wallet_sendCalls").length,
        1,
      );
    }),
  );
});
