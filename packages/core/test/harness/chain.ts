import { Effect } from "effect";
import { type Hash } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";

/**
 * Sends 1 wei between the first two dev accounts and returns the receipt.
 *
 * Tests send with `eth_sendTransactionSync`: anvil answers `eth_sendTransaction`
 * before the block is mined, so reading the chain right after would be a race.
 */
export const transfer = Effect.gen(function* () {
  const [from, to] = yield* Eth.accounts();
  return yield* Eth.sendTransactionSync({ from: from!, to: to!, value: 1n });
});

/** The receipt of a transaction, asked for until it is mined. */
export const mined = (hash: Hash.Hash) =>
  Eth.getTransactionReceipt(hash).pipe(
    Effect.repeat({ until: (receipt) => receipt !== null }),
    Effect.map((receipt) => receipt!),
  );
