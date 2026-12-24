/**
 * What a failure that says "it is over" rests on, looked at once more before it is said.
 *
 * ```text
 * one reverted, or its nonce was taken, and none is lost
 *   the block of each receipt            eth_getBlockByNumber(number)
 *     the block of the receipt           → it is over
 *     another one, or none               a reorg took it, or the node that gave the receipt is
 *                                        behind it. That receipt is forgotten, and the wait goes on.
 *                                        At 3 looks in a row, and for a minute → a TransportError
 * ```
 *
 * Whoever is told that a transaction is over signs it again, and pays twice when it is mined after
 * all. Receipts that all say a success ask for nothing.
 */
import { Effect } from "effect";
import { TransportError } from "../../errors/TransportError.ts";
import { ask } from "../../internal/ask.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { getBlockByNumber } from "../../rpc/namespaces/eth/blocks.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { isSure, seen, UNREAD } from "./signs.ts";
import type { Followed } from "./standing.ts";

/** Whether these transactions make a failure that says that they are over. */
const isFailure = (txs: ReadonlyArray<Followed>): boolean =>
  txs.every(({ lost }) => lost === undefined) &&
  txs.some(({ instead, receipt }) => instead !== undefined || receipt?.status === "reverted");

const elsewhere = ({ transactionHash, blockNumber, blockHash }: Receipt.Receipt) =>
  new TransportError({
    reason: { _tag: "MalformedResponse", body: null },
    message: `The node says that the transaction ${transactionHash} is in the block ${blockHash}, and gives another block, or none, at its number, ${blockNumber}. It may be several nodes, one of which is behind: ask another node`,
  });

/**
 * The transactions as they are when what they rest on holds. Otherwise those whose block the chain
 * does not have are on their way again.
 */
export const proven: (
  txs: ReadonlyArray<Followed>,
  waited: number,
) => Effect.Effect<ReadonlyArray<Followed>, Error, Transport> = Effect.fnUntraced(
  function* (txs, waited) {
    if (!isFailure(txs)) return txs;
    const numbers = new Set(txs.flatMap(({ receipt }) => receipt?.blockNumber ?? []));
    const hashes = new Map<bigint, Hash.Hash | null | undefined>();
    yield* Effect.forEach(
      numbers,
      (number) =>
        Effect.map(ask(getBlockByNumber(number, false)), (block) =>
          hashes.set(number, block?.hash),
        ),
      { concurrency: "unbounded", discard: true },
    );
    const holds = ({ receipt }: Followed) =>
      receipt === undefined || hashes.get(receipt.blockNumber) === receipt.blockHash;
    if (txs.every(holds)) return txs;
    return yield* Effect.forEach(txs, (tx) => {
      if (tx.receipt === undefined || holds(tx)) return Effect.succeed(tx);
      const misplaced = seen(tx.misplaced, waited);
      if (isSure(misplaced, waited, UNREAD)) return Effect.fail(elsewhere(tx.receipt));
      return Effect.succeed({ ...tx, receipt: undefined, settled: false, fresh: false, misplaced });
    });
  },
);
