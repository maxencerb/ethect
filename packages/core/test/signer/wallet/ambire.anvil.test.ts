import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Signer, Transport, Tx } from "../../../src/index.ts";
import { Eth } from "../../../src/rpc.ts";
import { anvil } from "../../harness/anvil.ts";
import * as Chain from "../../harness/chain.ts";
import { ANVIL, quickly } from "../../tx/kit.ts";
import { ambire, asked, wallet } from "./scripted.ts";

// Ambire answers `wallet_getCallsStatus` off the shape EIP-5792 gives (see `ambire`). Its
// meaning is plain: an app waiting for a batch it mined at once must not see it pending forever.
anvil("Tx.wait: a batch of an Ambire wallet", (it) => {
  it.effect("pending twice, then in a block: the wait gives the node's receipt", () =>
    Effect.gen(function* () {
      // the transaction of the batch, in a block already
      const mined = yield* Chain.transfer;
      const node = yield* Transport.Transport;
      let answers = 0;
      const provider = wallet({
        wallet_getCallsStatus: () =>
          ++answers <= 2
            ? // a head goes by after each: the wait asks again at the next one
              Chain.mine().pipe(
                Effect.provideService(Transport.Transport, node),
                Effect.as(ambire.pending),
              )
            : Effect.succeed(
                ambire.included({
                  transactionHash: mined.transactionHash,
                  blockHash: mined.blockHash,
                  blockNumber: Number(mined.blockNumber),
                }),
              ),
      });
      const handle: Tx.Handle = {
        _tag: "Handle",
        kind: "eip5792",
        id: `0x${"ba".repeat(32)}`,
        from: mined.from,
        chainId: ANVIL,
      };

      const receipts = yield* Tx.wait(handle).pipe(Effect.provide(Signer.wallet(provider)));

      assert.deepStrictEqual(receipts, [
        (yield* Eth.getTransactionReceipt(mined.transactionHash))!,
      ]);
      assert.deepStrictEqual(asked(provider), [
        "wallet_getCallsStatus",
        "wallet_getCallsStatus",
        "wallet_getCallsStatus",
      ]);
    }).pipe(quickly),
  );
});
