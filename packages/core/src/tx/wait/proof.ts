/**
 * What a failure of a wait rests on, looked at once more before it is said.
 *
 * ```text
 * the node forgot one, and nobody can say more
 *   a look of its signer that runs       ends first: it may send that one again just now
 *   the node is asked for it again       eth_getTransactionByHash
 *     not known                          → it is lost, unless its signer has just seen the node
 *                                        take it: the wait goes on
 *     known                              the wait goes on
 *
 * one reverted, or its nonce was taken, and none is lost
 *   the block of each receipt            eth_getBlockByNumber(number)
 *     the block of the receipt           → it is over
 *     another one, or none               a reorg took it, or the node that gave the receipt is
 *                                        behind it. That receipt is forgotten, and the wait goes on.
 *                                        At 3 looks in a row, and for a minute → a TransportError
 *
 * a signer names what took the place of a handle's calls
 *   its receipt                          eth_getTransactionReceipt. None: it proves nothing
 *     as deep as asked, with a block     → those calls are over. A minute after the first time it
 *     on top of its own, and that one    was named, one that is in the last block is enough
 *     is the one of the chain
 *     otherwise                          the wait goes on
 * ```
 *
 * Whoever is told that a transaction is over, or lost, signs it again, and pays twice when it is
 * mined after all. Receipts that all say a success ask for nothing.
 */
import { Effect } from "effect";
import { TransportError } from "../../errors/TransportError.ts";
import { ask } from "../../internal/ask.ts";
import * as Lookout from "../../internal/lookout.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { getBlockByNumber } from "../../rpc/namespaces/eth/blocks.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { type Confirmations, isDeep, reachOf } from "./depth.ts";
import { isKnown } from "./known.ts";
import * as Receipts from "./receipts.ts";
import { isSure, seen, UNREAD } from "./signs.ts";
import { isHeld } from "./silence.ts";
import type { Followed } from "./standing.ts";

/** A lost transaction, or the same one on its way when the node has it after all. */
const again = Effect.fnUntraced(function* (tx: Followed, waited: number) {
  const { hash, sent, lost } = tx;
  if (lost?.reason._tag !== "UnknownTransaction") return tx;
  yield* Lookout.quiet(sent?.from);
  if (yield* isKnown(tx)) return { hash, sent, heard: waited };
  return (yield* isHeld(tx)) ? { hash, sent } : tx;
});

/** Whether these transactions make a failure that says that they are over. */
const isFailure = (txs: ReadonlyArray<Followed>): boolean =>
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
    if (txs.some(({ lost }) => lost !== undefined)) {
      const looked = yield* Effect.forEach(txs, (tx) => again(tx, waited), {
        concurrency: "unbounded",
      });
      return looked.every((tx, index) => tx === txs[index]) ? txs : looked;
    }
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

/**
 * Whether a transaction is in the chain, as deep as asked, and `least` blocks deep. `undefined` when
 * the node has no receipt of it.
 */
export const isSettled: (
  hash: Hash.Hash,
  confirmations: Confirmations,
  least: number,
) => Effect.Effect<boolean | undefined, Error, Transport> = Effect.fnUntraced(function* (
  hash,
  confirmations = 1,
  least,
) {
  const receipt = yield* Receipts.of(hash);
  if (receipt === undefined) return undefined;
  const depth = typeof confirmations === "number" ? Math.max(confirmations, least) : confirmations;
  if (!isDeep(depth, receipt, yield* reachOf(depth))) return false;
  const block = yield* ask(getBlockByNumber(receipt.blockNumber, false));
  return block?.hash === receipt.blockHash;
});
