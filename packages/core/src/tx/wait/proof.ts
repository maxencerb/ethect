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
 *     not as deep as asked, or in a      the wait goes on
 *     block that the chain does not have
 *     as deep as asked, and a block is   → those calls are over
 *     on top of its own
 *     the same, in the last block        the wait goes on. That block is the last one for a
 *                                        minute → those calls are over
 *   the first time it says so            is its block final? eth_getBlockByNumber("finalized")
 *     it is, and as deep as asked        → those calls are over. It is not asked again
 * ```
 *
 * Whoever is told that a transaction is over, or lost, signs it again, and pays twice when it is
 * mined after all. Receipts that all say a success ask for nothing more: their block was seen when
 * they were read. It is the head, or is asked for by its number (standing.ts, follow.ts).
 */
import { Effect, Schedule } from "effect";
import { TransportError } from "../../errors/TransportError.ts";
import { AT_ONCE } from "../../internal/atOnce.ts";
import { hashAt, saidOf } from "../../internal/inChain.ts";
import * as Lookout from "../../internal/lookout.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { type Confirmations, isDeep, reachOf } from "./depth.ts";
import { isKnown } from "./known.ts";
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
 * Waits until the chain has the block of a receipt, for more than a slot of Ethereum: the node may be
 * behind the one that gave it. Then it fails, as a reorg may have taken that block.
 */
export const placed = (receipt: Receipt.Receipt): Effect.Effect<void, Error, Transport> =>
  Effect.flatMap(hashAt(receipt.blockNumber), (hash) =>
    hash === receipt.blockHash ? Effect.void : Effect.fail(elsewhere(receipt)),
  ).pipe(Effect.retry({ schedule: Schedule.spaced("5 seconds"), times: 3 }));

/**
 * The transactions whose receipts are of blocks that the chain has. The others are on their way: their
 * receipt is forgotten, and read again at the next head. The block of a receipt that `isPlaced` is not
 * asked for.
 */
export const inBlocks: (
  txs: ReadonlyArray<Followed>,
  waited: number,
  isPlaced?: (receipt: Receipt.Receipt) => boolean,
) => Effect.Effect<ReadonlyArray<Followed>, Error, Transport> = Effect.fnUntraced(function* (
  txs,
  waited,
  isPlaced = () => false,
) {
  const asked = txs.flatMap(({ receipt }) => (receipt && !isPlaced(receipt) ? receipt : []));
  const numbers = new Set(asked.map(({ blockNumber }) => blockNumber));
  const hashes = new Map<bigint, Hash.Hash | undefined>();
  yield* Effect.forEach(
    numbers,
    (number) => Effect.map(hashAt(number), (hash) => hashes.set(number, hash)),
    { ...AT_ONCE, discard: true },
  );
  const holds = ({ receipt }: Followed) =>
    receipt === undefined ||
    isPlaced(receipt) ||
    hashes.get(receipt.blockNumber) === receipt.blockHash;
  if (txs.every(holds)) return txs;
  return yield* Effect.forEach(txs, (tx) =>
    holds(tx) ? Effect.succeed(tx) : misplaced(tx, tx.receipt!, waited),
  );
});

/**
 * One whose receipt is of another block than the one the chain has there: on its way again. When that
 * lasts, two nodes contradict each other, and nobody can say.
 */
export const misplaced = (
  tx: Followed,
  receipt: Receipt.Receipt,
  waited: number,
): Effect.Effect<Followed, Error> => {
  const sign = seen(tx.misplaced, waited);
  return isSure(sign, waited, UNREAD)
    ? Effect.fail(elsewhere(receipt))
    : Effect.succeed({ ...tx, receipt: undefined, settled: false, fresh: false, misplaced: sign });
};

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
      const looked = yield* Effect.forEach(txs, (tx) => again(tx, waited), AT_ONCE);
      return looked.every((tx, index) => tx === txs[index]) ? txs : looked;
    }
    return isFailure(txs) ? yield* inBlocks(txs, waited) : txs;
  },
);

/** Where a transaction is that took the place of other calls. */
export type Place =
  /** Not as deep as asked, or in a block that the chain does not have. */
  | { readonly _tag: "shallow" }
  /** As deep as asked, in the last block of the chain: this one. */
  | { readonly _tag: "last"; readonly block: Hash.Hash }
  /** As deep as asked, and a block is on top of its own. */
  | { readonly _tag: "settled" };

/** Where a transaction is. `undefined` when the node has no receipt of it. */
export const placeOf: (
  hash: Hash.Hash,
  confirmations: Confirmations,
) => Effect.Effect<Place | undefined, Error, Transport> = Effect.fnUntraced(
  function* (hash, confirmations) {
    const receipt = yield* saidOf(hash);
    if (receipt === undefined) return undefined;
    // at two blocks deep, the second one is on top of its own
    const topped = typeof confirmations === "string" ? confirmations : 2;
    const reach = yield* reachOf(topped);
    if (!isDeep(confirmations, receipt, reach)) return { _tag: "shallow" };
    const { blockHash, blockNumber } = receipt;
    if ((yield* hashAt(blockNumber)) !== blockHash) return { _tag: "shallow" };
    return isDeep(topped, receipt, reach)
      ? { _tag: "settled" }
      : { _tag: "last", block: blockHash };
  },
);

/**
 * Whether what took the place of other calls did so for good: in the chain, at or below its final
 * block, and as deep as asked. Its signer then says it once. A node that cannot say proves nothing.
 */
export const isFinal: (
  hash: Hash.Hash,
  confirmations: Confirmations,
) => Effect.Effect<boolean, never, Transport> = Effect.fnUntraced(
  function* (hash, confirmations) {
    const receipt = yield* saidOf(hash);
    if (receipt === undefined) return false;
    // what is final is "safe" too
    const depth = typeof confirmations === "string" ? "finalized" : confirmations;
    const [final, reach] = yield* Effect.all(
      [reachOf("finalized"), depth === "finalized" ? Effect.undefined : reachOf(depth)],
      { concurrency: "unbounded" },
    );
    return (
      isDeep("finalized", receipt, final) &&
      (depth === "finalized" || isDeep(depth, receipt, reach)) &&
      // the last thing asked: the chain that is that far has its block
      (yield* hashAt(receipt.blockNumber)) === receipt.blockHash
    );
  },
  Effect.orElseSucceed(() => false),
);
