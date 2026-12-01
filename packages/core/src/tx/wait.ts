/**
 * Waiting for what was submitted.
 *
 * ```text
 * what a signer answered   is on a chain: on a transport of another one → UnknownChain
 * transaction hashes    the node is asked, at every head of Block.watch         wait/follow.ts
 * a handle              the signer is asked, at every head: Signer.status(handle)
 *   pending             the wait goes on
 *   included            its hashes are followed on the node, for the receipts and the depth
 *                       none named at 3 heads in a row → SignerError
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
import type { Constructors } from "../internal/calls.ts";
import { chainId as transportChainId } from "../internal/chainId.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import { SignerError } from "../signer/errors.ts";
import { Signer } from "../signer/service.ts";
import { UnknownChain } from "../transport/chains.ts";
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

/** Heads in a row at which a signer says a handle is in a block and names no transaction. */
const UNNAMED = 3;

/**
 * Where a handle stands once its signer has settled on it: no longer pending, and with its
 * transactions named when it says they are in a block. A wallet may list the receipts of a
 * batch a moment after it says the batch is in: it is asked again, a few heads in a row.
 */
const outcomeOf = (handle: Handle) =>
  Signer.use((signer) =>
    ticks.pipe(
      Stream.mapEffect(() => signer.status(handle)),
      Stream.mapAccum(
        () => 0,
        (unnamed, status) => {
          if (status._tag === "pending") return [0, []] as const;
          if (status._tag !== "included" || status.hashes.length > 0) return [0, [status]] as const;
          return [unnamed + 1, unnamed + 1 < UNNAMED ? [] : [status]] as const;
        },
      ),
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
    if (outcome._tag === "included" && outcome.hashes.length === 0) {
      return yield* new SignerError({
        reason: "Unknown",
        message: `The signer says the calls of ${handle.id} are in a block, and names no transaction: there is no receipt to read`,
      });
    }
    const receipts = yield* follow(
      outcome.hashes.map((hash) => followed(hash)),
      confirmations,
    );
    // Its transactions are not one per call: a revert does not say which call it was.
    yield* succeeded(receipts, errors, false);
    if (outcome._tag === "included") return receipts;
    // the signer says it reverted, and no receipt does: nothing says why
    return yield* new TxReverted({ reason: Err.decode([], "0x"), receipts });
  }).pipe(Effect.scoped);

/**
 * What a signer answered, waited for on the transport in context, whichever chain it is on:
 * `Tx.send` waits this way for what it has just submitted there.
 */
export const settled = (
  pending: Pending,
  options: Options,
): Effect.Effect<
  ReadonlyArray<Receipt.Receipt>,
  TxReverted<unknown> | TxDropped | SignerError | Transport.Error,
  Signer | Transport.Transport
> => (pending._tag === "Handle" ? ofHandle(pending, options) : ofHashes(pending, options));

/**
 * What was submitted is on a chain, and is waited for on that chain: a pending read back from
 * storage is where a transport of another one is in context.
 */
const onItsChain = ({ chainId }: Pending) =>
  Effect.flatMap(transportChainId, (actual) =>
    actual === chainId
      ? Effect.void
      : Effect.fail(
          new UnknownChain({
            chainId,
            message: `What was submitted is on chain ${chainId}, and the transport in context is on chain ${actual}: wait for it under Transport.on(${chainId}), or with the transport of that chain`,
          }),
        ),
  );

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
  <const Errors extends ReadonlyArray<new (value: any) => unknown> = readonly []>(
    pending: Transactions,
    options?: WaitOptions<Errors>,
  ): Effect.Effect<
    ReadonlyArray<Receipt.Receipt>,
    TxReverted<InstanceType<Errors[number]>> | TxDropped | UnknownChain | Transport.Error,
    Transport.Transport
  >;
  <const Errors extends ReadonlyArray<new (value: any) => unknown> = readonly []>(
    pending: Pending,
    options?: WaitOptions<Errors>,
  ): Effect.Effect<
    ReadonlyArray<Receipt.Receipt>,
    | TxReverted<InstanceType<Errors[number]>>
    | TxDropped
    | UnknownChain
    | SignerError
    | Transport.Error,
    Signer | Transport.Transport
  >;
} = (pending: Hash.Hash | Pending, options: Options = {}): Effect.Effect<any, any, any> =>
  // A signer is needed for a handle alone, which the signatures say.
  Effect.suspend((): Effect.Effect<any, any, any> => {
    if (typeof pending !== "string") {
      return Effect.andThen(onItsChain(pending), settled(pending, options));
    }
    // A hash from anywhere: one transaction, which is no call of a list, and on no chain it says.
    return follow([followed(pending)], options.confirmations).pipe(
      Effect.flatMap((receipts) => succeeded(receipts, options.errors ?? [], false)),
      Effect.map(([receipt]) => receipt),
    );
  });
