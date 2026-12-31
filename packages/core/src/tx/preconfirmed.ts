/**
 * What a transaction did in a block that is still being built, on a chain that shows it.
 *
 * ```text
 * a hash, or what sent transactions      eth_getTransactionReceipt(hash), every 200 ms, until there is
 *                                        one: of the block being built, or of the block itself
 * a handle with no hash                  its signer, Sender.status, every 200 ms, until it names the
 *                                        transactions. Then their receipts
 * ```
 *
 * It is for a screen. It has another type than a receipt, and tells the signer nothing: a nonce is
 * free, or used, once `Tx.wait` says so.
 */
import { Duration, Effect, Option, Schedule } from "effect";
import { AT_ONCE } from "../internal/atOnce.ts";
import { asDuration } from "../internal/duration.ts";
import { saidOf } from "../internal/inChain.ts";
import { onChain } from "../internal/onChain.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type { SignerError } from "../signer/errors.ts";
import { Sender } from "../signer/service.ts";
import type * as Transport from "../transport/service.ts";
import type { TransportUnknownChain } from "../transport/unknownChain.ts";
import { invalidOption, type TxUnsupported } from "./errors.ts";
import type { Handle, Pending, Preconfirmed, PreconfirmedOptions, Transactions } from "./Tx.ts";
import { besideSend } from "./unsent.ts";
import { ownOf } from "./wait/own.ts";

/** What a receipt says that holds before its block does: no hash of a block, which is of none. */
const early = (found: Receipt.Receipt, from?: Address.Address, said?: Said): Preconfirmed => {
  const own = from === undefined || said?.logs ? undefined : ownOf(found, from);
  const { transactionHash, blockNumber, status, gasUsed, logs } = own?.receipt ?? found;
  const isReverted = said?._tag === "Reverted" || own?.why !== undefined;
  return {
    transactionHash,
    blockNumber,
    status: isReverted ? "reverted" : (status ?? "success"),
    gasUsed,
    logs: logs.slice(said?.logs?.from, said?.logs?.to).map((log) => ({ ...log, blockHash: null })),
  };
};

/** What the signer of a handle says once it has its transactions. */
type Said = Extract<Handle.Status, { readonly hashes: unknown }>;

/** Asks again until there is an answer, with a pause between two. */
const until = <A, E, R>(
  question: Effect.Effect<Option.Option<A>, E, R>,
  pause: Duration.Duration,
): Effect.Effect<A, E, R> =>
  Effect.repeat(question, { until: Option.isSome, schedule: Schedule.spaced(pause) }).pipe(
    Effect.map(Option.getOrThrow),
  );

/** The first receipt that the node has of each. */
const each = (
  hashes: ReadonlyArray<Hash.Hash>,
  pause: Duration.Duration,
  from?: Address.Address,
  said?: Said,
) =>
  Effect.forEach(
    hashes,
    (hash) =>
      until(Effect.map(saidOf(hash), Option.fromUndefinedOr), pause).pipe(
        Effect.map((found) => early(found, from, said)),
      ),
    AT_ONCE,
  );

/** The transactions of a handle, as its signer names them. */
const named = (handle: Handle, pause: Duration.Duration) =>
  until(
    Sender.use(({ status }) => status(handle)).pipe(
      Effect.map((now) =>
        "hashes" in now && now.hashes.length > 0 ? Option.some(now) : Option.none(),
      ),
    ),
    pause,
  );

const paused = (every: Duration.Input): Effect.Effect<Duration.Duration, TxUnsupported> => {
  const given = asDuration(every);
  return Option.isSome(given) && Duration.isGreaterThan(given.value, Duration.zero)
    ? Effect.succeed(given.value)
    : Effect.fail(invalidOption("every", 'a duration above zero, as "200 millis" is', every));
};

/**
 * Gives the first result the node shows for a transaction. A node that serves Flashblocks can
 * show it while the block is still being built. It asks for the receipt every 200 ms until there
 * is one. Set `every` to change the interval.
 *
 * Show it, and act on what {@link wait} gives: a block that is being built may be made again without
 * the transaction. A revert is no failure here: its `status` is `"reverted"`. On a chain that shows
 * nothing early, it comes with the block.
 *
 * It never says that a transaction was dropped or lost, and goes on asking: give it a limit, with
 * `Effect.timeoutOption`.
 *
 * ```text
 * service   Transport. Sender (a signer), for a handle
 * RPC       eth_getTransactionReceipt, every 200 ms, for each transaction that has none yet
 * ```
 */
export const preconfirmed: {
  (
    transaction: Hash.Hash,
    options?: PreconfirmedOptions,
  ): Effect.Effect<Preconfirmed, TxUnsupported | Transport.Error, Transport.Transport>;
  (
    pending: Transactions,
    options?: PreconfirmedOptions,
  ): Effect.Effect<
    ReadonlyArray<Preconfirmed>,
    TxUnsupported | TransportUnknownChain | Transport.Error,
    Transport.Transport
  >;
  (
    pending: Pending,
    options?: PreconfirmedOptions,
  ): Effect.Effect<
    ReadonlyArray<Preconfirmed>,
    TxUnsupported | TransportUnknownChain | SignerError | Transport.Error,
    Sender | Transport.Transport
  >;
} = (
  pending: Hash.Hash | Pending,
  { every = "200 millis" }: PreconfirmedOptions = {},
): Effect.Effect<any, any, any> =>
  Effect.flatMap(paused(every), (pause): Effect.Effect<any, any, any> => {
    if (typeof pending === "string") return Effect.map(each([pending], pause), ([one]) => one);
    const { from, hashes = [] } = pending;
    const found =
      pending._tag === "Handle" && hashes.length === 0
        ? Effect.flatMap(named(pending, pause), (said) => each(said.hashes, pause, from, said))
        : each(hashes, pause, from);
    return Effect.andThen(onChain(pending.chainId, "What was submitted", "look for it"), found);
  }).pipe(besideSend);
