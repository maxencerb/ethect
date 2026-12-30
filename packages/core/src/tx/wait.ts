/**
 * Waiting for what was submitted. Whoever knows where it stands is asked first, and blocks are
 * watched only when the answer says it is not over.
 *
 * ```text
 * what a signer answered   is on a chain: on a transport of another one → TransportUnknownChain
 *                       through a wallet given for no chain, that its user moves meanwhile
 *                       → TransportError, WrongChain: the next chain says nothing of it
 * transaction hashes    the node: the receipts first, then the heads of Block.watch for what
 *                       is in no block yet, or not deep enough                  wait/follow.ts
 * a handle              the signer says where it stands, then the node gives the receipts
 *                                                                               wait/handle.ts
 *
 * nothing is on its way any more, and every receipt is as deep as asked
 *   one is lost         → TxLost
 *   one reverted        → TxReverted. For a handle, of the call the signer names, if it names
 *                       one, and with the reason it gives. None given → wait/reason.ts
 *   one was dropped     → TxDropped
 *   a batch the account sent itself ran nothing: its code was gone → TxReverted   wait/idle.ts
 *   otherwise           → the receipts, in the order of the hashes
 *
 * each failure holds the receipts of all that is in a block
 * ```
 */
import { Effect } from "effect";
import * as Err from "../contract/Err.ts";
import { type Constructors, type Input, isCalls } from "../internal/calls.ts";
import { merge } from "../internal/merge.ts";
import { onChain, staying, stayingHere } from "../internal/onChain.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type { SignerError } from "../signer/errors.ts";
import type { Sender } from "../signer/service.ts";
import type { TransportUnknownChain } from "../transport/unknownChain.ts";
import type * as Transport from "../transport/service.ts";
import { type Known, type Source, reverted } from "./declared.ts";
import { changed, type TxDropped, TxLost, type TxUnsupported } from "./errors.ts";
import { limited, timedOut } from "./limited.ts";
import { nonceAt } from "./nonceAt.ts";
import { Options as Set } from "./options.ts";
import { besideSend } from "./unsent.ts";
import type { Reverted, Pending, Reverts, Sendable, Transactions, WaitOptions } from "./Tx.ts";
import { checkedDepth } from "./wait/depth.ts";
import { type Ended, follow } from "./wait/follow.ts";
import { goneOf, isOthers, ofHandle, unrun } from "./wait/handle.ts";
import { idle } from "./wait/idle.ts";
import { type Own, ownOf } from "./wait/own.ts";
import { succeeded } from "./wait/reason.ts";

type Options = WaitOptions<Constructors, Input>;

/**
 * The receipts of what ended well, or how it did not. Nobody knowing comes first: nothing is said
 * to be over while a part of it may still be mined.
 */
const judged = Effect.fnUntraced(function* (
  { receipts: places, lost, dropped }: Ended,
  source: Source,
  // of a hash alone nobody knows whose it is
  from: Address.Address | undefined,
  callOf: (transaction: number) => Omit<Known, "data">,
  atomic = false,
) {
  if (lost !== undefined) return yield* lost;
  const own = places.map((receipt): Own | undefined =>
    receipt && from !== undefined ? ownOf(receipt, from) : receipt && { receipt },
  );
  const ended = own.map((one) => one?.receipt);
  const receipts = yield* succeeded(ended, source, callOf, atomic);
  const index = own.findIndex((one) => one?.why !== undefined);
  if (index !== -1) {
    return yield* reverted({ ...callOf(index), ...own[index]!.why }, source, receipts);
  }
  return dropped === undefined ? receipts : yield* dropped;
});

/** Transactions by their hashes, one per call or one for all: only the node is asked. */
const ofHashes = (
  pending: Transactions,
  source: Source,
  confirmations: Options["confirmations"],
) => {
  const { hashes, others, contents, from, atomic } = pending;
  const transactions = hashes.map((hash, index) => {
    // What its signer says of it, which no node is asked for.
    const nonce = nonceAt(pending, index);
    if (nonce === undefined) return { hash };
    const content = contents?.[index];
    const sent = { from, nonce, others: others?.[index] ?? [] };
    return { hash, sent: content ? { ...sent, content: { hash: content, whole: true } } : sent };
  });
  return Effect.flatMap(follow(transactions, confirmations), (found) => {
    // The transaction of a bundler or a relayer: the calls may be in another one.
    const lost = isOthers(found, from)
      ? (goneOf(hashes, found)?.lost ?? unrun(found.receipts, from))
      : undefined;
    const ended = lost === undefined ? found : { ...found, lost };
    // of calls run as one, what the account gave says which reverted
    const callOf = (call: number) => (atomic === true ? {} : { call, alone: hashes.length === 1 });
    return Effect.tap(judged(ended, source, from, callOf, atomic), (receipts) =>
      Effect.forEach(receipts, (receipt, index) =>
        Effect.flatMap(idle(pending, receipt, index), (undone) =>
          undone === undefined
            ? Effect.void
            : Effect.fail(reverted({ data: "0x", undone }, source, receipts)),
        ),
      ),
    );
  });
};

/** With the nonce to send a lost transaction again at, when its signer is not here to say it. */
const withNonce = (pending: Pending, { reason, transaction }: TxLost) => {
  if (reason._tag !== "UnknownTransaction" || reason.nonce !== undefined) return {};
  if (pending._tag !== "Transactions" || transaction === undefined) return {};
  const said = nonceAt(pending, pending.hashes.indexOf(transaction));
  return said === undefined ? {} : { reason: { ...reason, nonce: said } };
};

/**
 * What a signer answered, waited for on the transport in context, whichever chain it is on:
 * `Tx.send` waits this way for what it has just submitted there, and reads a revert with the
 * calls it submitted.
 */
export const settled = (
  pending: Pending,
  source: Source,
  { confirmations }: Pick<Options, "confirmations">,
): Effect.Effect<
  ReadonlyArray<Receipt.Receipt>,
  Reverted<unknown> | TxDropped | TxLost | SignerError | Transport.Error,
  Sender | Transport.Transport
> => {
  const ended: ReturnType<typeof settled> =
    pending._tag === "Handle"
      ? ofHandle(pending, source, confirmations)
      : ofHashes(pending, source, confirmations);
  // what is lost can be waited for again
  return Effect.catchTag(staying(pending.chainId)(ended), "TxLost", (lost) =>
    Effect.fail(changed(lost, { pending, ...withNonce(pending, lost) })),
  );
};

/**
 * What a revert is read with. Hashes are one per call: a list that has not as many is of other calls
 * too, such as those of a later step, and its errors alone are read.
 */
const sourceOf = (pending: Hash.Hash | Pending, { calls: given, errors }: Options): Source => {
  if (given === undefined) return { errors };
  const calls = isCalls(given) ? given : [given];
  const count =
    typeof pending === "string"
      ? 1
      : pending._tag === "Transactions" && pending.atomic !== true
        ? pending.hashes.length
        : calls.length;
  return count === calls.length
    ? { calls, errors }
    : { errors: [...Err.of(calls), ...(errors ?? [])] };
};

/**
 * Waits for what was submitted, with options that are merged already, for as long as it takes. It
 * is on a chain, and is waited for there: one read back from storage meets any transport.
 */
export const waitedFor = (pending: Pending, options: Options) =>
  checkedDepth(options.confirmations).pipe(
    Effect.andThen(onChain(pending.chainId, "What was submitted", "wait for it")),
    Effect.andThen(settled(pending, sourceOf(pending, options), options)),
  );

/** Waits for what was submitted to be in a block, as deep as asked. Fails if it reverted. */
export const wait: {
  <
    const Errors extends ReadonlyArray<new (value: any) => unknown> = readonly [],
    const Calls extends Sendable | ReadonlyArray<Sendable> = readonly [],
  >(
    transaction: Hash.Hash,
    options?: WaitOptions<Errors, Calls>,
  ): Effect.Effect<
    Receipt.Receipt,
    | Reverted<InstanceType<Errors[number]> | Reverts<Calls>>
    | TxDropped
    | TxLost
    | TxUnsupported
    | Transport.Error,
    Transport.Transport
  >;
  <
    const Errors extends ReadonlyArray<new (value: any) => unknown> = readonly [],
    const Calls extends Sendable | ReadonlyArray<Sendable> = readonly [],
  >(
    pending: Transactions,
    options?: WaitOptions<Errors, Calls>,
  ): Effect.Effect<
    ReadonlyArray<Receipt.Receipt>,
    | Reverted<InstanceType<Errors[number]> | Reverts<Calls>>
    | TxDropped
    | TxLost
    | TxUnsupported
    | TransportUnknownChain
    | Transport.Error,
    Transport.Transport
  >;
  <
    const Errors extends ReadonlyArray<new (value: any) => unknown> = readonly [],
    const Calls extends Sendable | ReadonlyArray<Sendable> = readonly [],
  >(
    pending: Pending,
    options?: WaitOptions<Errors, Calls>,
  ): Effect.Effect<
    ReadonlyArray<Receipt.Receipt>,
    | Reverted<InstanceType<Errors[number]> | Reverts<Calls>>
    | TxDropped
    | TxLost
    | TxUnsupported
    | TransportUnknownChain
    | SignerError
    | Transport.Error,
    Sender | Transport.Transport
  >;
  // the last one is that of a pipe: Effect.flatMap(submitted, Tx.wait)
  (
    pending: Pending,
  ): Effect.Effect<
    ReadonlyArray<Receipt.Receipt>,
    | Reverted<never>
    | TxDropped
    | TxLost
    | TxUnsupported
    | TransportUnknownChain
    | SignerError
    | Transport.Error,
    Sender | Transport.Transport
  >;
} = (pending: Hash.Hash | Pending, given: Options = {}): Effect.Effect<any, any, any> =>
  // A signer is needed for a handle alone, which the signatures say.
  Effect.flatMap(Set, ({ confirmations, timeout }): Effect.Effect<any, any, any> => {
    const options: Options = merge({ confirmations, timeout }, given);
    if (typeof pending !== "string") {
      return limited(waitedFor(pending, options), options.timeout, ({ receipts }) =>
        Effect.fail(timedOut({ left: pending, receipts })),
      );
    }
    // A hash from anywhere: one transaction, which is no call of a list, and on no chain it says.
    const waiting = follow([{ hash: pending }], options.confirmations).pipe(
      Effect.flatMap((ended) => judged(ended, sourceOf(pending, options), undefined, () => ({}))),
      Effect.map(([receipt]) => receipt),
      stayingHere,
    );
    const waited = limited(waiting, options.timeout, ({ receipts }) =>
      Effect.fail(new TxLost({ reason: { _tag: "TimedOut" }, transaction: pending, receipts })),
    );
    return Effect.andThen(checkedDepth(options.confirmations), waited);
  }).pipe(besideSend);
