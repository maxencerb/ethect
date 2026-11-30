/**
 * Waiting for what was submitted.
 *
 * ```text
 * transaction hashes    the node is asked, at every head of Block.watch         wait/follow.ts
 * a handle              the signer is asked, at every head: Signer.status(handle)
 *   pending             the wait goes on
 *   included            its hashes are followed on the node, for the receipts and the depth
 *   reverted            the same, then TxReverted
 *   dropped             → TxDropped
 *
 * every receipt is there, as deep as asked
 *   one reverted        → TxReverted, with why                                  wait/reason.ts
 *   otherwise           → the receipts, in the order of the hashes
 * ```
 */
import { Effect, Stream } from "effect";
import * as Block from "../chain/Block.ts";
import * as Err from "../contract/Err.ts";
import type { Constructors, Env } from "../internal/calls.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import { SignerError } from "../signer/errors.ts";
import { Signer } from "../signer/service.ts";
import type * as Transport from "../transport/service.ts";
import { TxDropped, TxReverted } from "./errors.ts";
import type { Handle, Pending, Transactions, WaitOptions } from "./Tx.ts";
import { follow, followed } from "./wait/follow.ts";
import { reasonOf } from "./wait/reason.ts";
import { first, ticks } from "./wait/ticks.ts";

type Options = WaitOptions<Constructors>;

/**
 * The receipts when every transaction succeeded. One that reverted fails the wait, with why.
 * Which call it was is said when the transactions are one per call, in order.
 */
const succeeded = (
  receipts: ReadonlyArray<Receipt.Receipt>,
  errors: Constructors,
  perCall: boolean,
) =>
  Effect.gen(function* () {
    const call = receipts.findIndex((receipt) => receipt.status === "reverted");
    const reverted = receipts[call];
    if (reverted === undefined) return receipts;
    const reason = yield* reasonOf(reverted, errors);
    return yield* new TxReverted({ reason, receipts, ...(perCall && { call }) });
  });

/** Transactions by their hashes, one per call: only the node is asked. */
const ofHashes = (
  { hashes, nonces, from }: Transactions,
  { confirmations, errors = [] }: Options,
) => {
  const transactions = hashes.map((hash, index) => {
    const nonce = nonces?.[index];
    return followed(hash, nonce === undefined ? undefined : { from, nonce });
  });
  return Effect.flatMap(follow(transactions, confirmations), (receipts) =>
    succeeded(receipts, errors, true),
  );
};

/** Where a handle stands once its signer no longer says it is pending. */
const outcomeOf = (handle: Handle) =>
  Signer.use((signer) =>
    ticks.pipe(
      Stream.mapEffect(() => signer.status(handle)),
      Stream.filter((status) => status._tag !== "pending"),
      first,
    ),
  );

/** A handle: its signer says where it stands, then the node gives the receipts. */
const ofHandle = (handle: Handle, { confirmations, errors = [] }: Options) =>
  Effect.gen(function* () {
    // The heads are watched from the first half of the wait to the end of the second: the
    // stream of the transport is not stopped and started again in between.
    yield* Effect.forkScoped(Effect.ignore(Stream.runDrain(Block.watch)));
    const outcome = yield* outcomeOf(handle);
    if (outcome._tag !== "included" && outcome._tag !== "reverted") {
      return yield* new TxDropped({ receipts: [] });
    }
    const receipts = yield* follow(
      outcome.hashes.map((hash) => followed(hash)),
      confirmations,
    );
    // Its transactions are not one per call: a revert does not say which call it was.
    yield* succeeded(receipts, errors, false);
    if (outcome._tag === "reverted") {
      // the signer says so, and no receipt does: nothing says why
      return yield* new TxReverted({ reason: Err.decode([], "0x"), receipts });
    }
    if (receipts.length === 0) {
      return yield* new SignerError({
        reason: "Unknown",
        message: `The signer says the calls of ${handle.id} are in a block, and names no transaction: there is no receipt to read`,
      });
    }
    return receipts;
  }).pipe(Effect.scoped);

/** Waits for what was submitted to be in a block, as deep as asked. Fails if it reverted. */
export const wait: {
  (
    transaction: Hash.Hash,
    options?: WaitOptions,
  ): Effect.Effect<
    Receipt.Receipt,
    TxReverted<never> | TxDropped | Transport.Error,
    Transport.Transport
  >;
  <const Errors extends Constructors = readonly []>(
    pending: Transactions,
    options?: WaitOptions<Errors>,
  ): Effect.Effect<
    ReadonlyArray<Receipt.Receipt>,
    TxReverted<InstanceType<Errors[number]>> | TxDropped | Transport.Error,
    Transport.Transport
  >;
  <const Errors extends Constructors = readonly []>(
    pending: Pending,
    options?: WaitOptions<Errors>,
  ): Effect.Effect<
    ReadonlyArray<Receipt.Receipt>,
    TxReverted<InstanceType<Errors[number]>> | TxDropped | SignerError | Transport.Error,
    Env
  >;
} = (pending: Hash.Hash | Pending, options: Options = {}): Effect.Effect<any, any, any> =>
  // A signer is needed for a handle alone, which the signatures say.
  Effect.suspend((): Effect.Effect<any, any, any> => {
    if (typeof pending !== "string") {
      return pending._tag === "Handle" ? ofHandle(pending, options) : ofHashes(pending, options);
    }
    // A hash from anywhere: one transaction, which is no call of a list.
    return follow([followed(pending)], options.confirmations).pipe(
      Effect.flatMap((receipts) => succeeded(receipts, options.errors ?? [], false)),
      Effect.map(([receipt]) => receipt),
    );
  });
