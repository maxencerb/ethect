/**
 * Waiting for what was submitted. Whoever knows where it stands is asked first, and blocks are
 * watched only when the answer says it is not over.
 *
 * ```text
 * what a signer answered   is on a chain: on a transport of another one → TransportUnknownChain
 * transaction hashes    the node: the receipts first, then the heads of Block.watch for what
 *                       is in no block yet, or not deep enough                  wait/follow.ts
 * a handle              the signer: Sender.status(handle) first, then at every head while it
 *                       says it is pending
 *   cannot say          asked again at the next head, the first ask included. At 3 in a row
 *                       → that SignerError. "UnknownBatch", a wallet that does not know it:
 *                       at once, since that one never will
 *   included            its hashes are waited for on the node, for the receipts and the depth:
 *                       the signer is asked no more
 *                       none named: asked again at the heads. At 3 in a row → SignerError
 *   reverted            the same, then TxReverted: of the call the signer names, if it names
 *                       one, and with the reason it gives. It gives none → wait/reason.ts
 *   dropped             → TxDropped
 * a handle that has     the node, for their receipts: all there, and the signer is asked nothing.
 * hashes                Otherwise both, the node by those hashes and the signer as above, until one
 *                       of the two knows how it ended                                  ofNamed
 *
 * every receipt is there, as deep as asked
 *   one reverted        → TxReverted, with why                                  wait/reason.ts
 *   otherwise           → the receipts, in the order of the hashes
 * ```
 */
import { Effect, Fiber, Result, type Scope, Stream } from "effect";
import * as Block from "../chain/Block.ts";
import type { Constructors } from "../internal/calls.ts";
import { chainId as transportChainId } from "../internal/chainId.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import { SignerError } from "../signer/errors.ts";
import { Sender } from "../signer/service.ts";
import { TransportUnknownChain } from "../transport/chains.ts";
import type * as Transport from "../transport/service.ts";
import { type Source, reverted } from "./declared.ts";
import { TxDropped, type TxReverted } from "./errors.ts";
import { Options as Said } from "./options.ts";
import type { Handle, Pending, Transactions, WaitOptions } from "./Tx.ts";
import { begin, finish, follow, type Followed, followed, isMined } from "./wait/follow.ts";
import { succeeded } from "./wait/reason.ts";
import { first as firstOf, ticks } from "./wait/ticks.ts";

type Options = WaitOptions<Constructors>;

/** Transactions by their hashes, one per call: only the node is asked. */
const ofHashes = (
  { hashes, nonces, fields, from }: Transactions,
  source: Source,
  confirmations: Options["confirmations"],
) => {
  const transactions = hashes.map((hash, index) => {
    // said by the signer, in either place it says it
    const nonce = nonces?.[index] ?? fields?.[index]?.nonce;
    return followed(hash, nonce === undefined ? undefined : { from, nonce });
  });
  return Effect.flatMap(follow(transactions, confirmations), (receipts) =>
    succeeded(receipts, source, (transaction) => transaction),
  );
};

/** Heads in a row at which a signer says a handle is in a block and names no transaction. */
const UNNAMED = 3;

/** Answers in a row in which a signer could not say where a handle stands, the first included. */
const UNREAD = 3;

/**
 * Whether a wait can act on what a signer says of a handle: it is no longer pending, and its
 * transactions are named. A wallet may list the receipts of a batch a moment after it says the
 * batch is in: it is asked again.
 */
const isSettled = (status: Handle.Status) =>
  status._tag !== "pending" && (status._tag !== "included" || status.hashes.length > 0);

/** What a signer said of a handle in the answers before: how many in a row said nothing to act on. */
interface Said {
  /** In a block, with no transaction named. */
  readonly unnamed: number;
  /** No status at all: the signer could not say. */
  readonly unread: number;
}

/**
 * One answer of a signer, at a head, and the status a wait acts on when it is one. A failure to
 * say passes the head, until it is the third in a row: the wait fails with it.
 */
const heard = (
  { unnamed, unread }: Said,
  answer: Result.Result<Handle.Status, SignerError>,
): Effect.Effect<readonly [Said, ReadonlyArray<Handle.Status>], SignerError> => {
  if (Result.isFailure(answer)) {
    if (unread + 1 >= UNREAD) return Effect.fail(answer.failure);
    return Effect.succeed([{ unnamed, unread: unread + 1 }, []]);
  }
  const status = answer.success;
  if (isSettled(status)) return Effect.succeed([{ unnamed: 0, unread: 0 }, [status]]);
  // how many heads in a row named no transaction, this one included
  const now = status._tag === "pending" ? 0 : unnamed + 1;
  return Effect.succeed([{ unnamed: now, unread: 0 }, now < UNNAMED ? [] : [status]]);
};

/**
 * What a signer says of a handle at the heads, until it is a status to act on. `answer` asks
 * it, and `first` is what it said before any head.
 */
const atHeads = Effect.fnUntraced(function* (
  answer: Effect.Effect<
    Result.Result<Handle.Status, SignerError>,
    SignerError,
    Transport.Transport
  >,
  first: Result.Result<Handle.Status, SignerError>,
) {
  // The heads are watched from here to the end of the wait: the stream of the transport
  // is not stopped and started again between the signer's answer and the receipts.
  yield* Effect.forkScoped(Effect.ignore(Stream.runDrain(Block.watch)));
  return yield* ticks.pipe(
    Stream.mapEffect(() => answer),
    // The first answer counts among the failures in a row, and not among the heads that
    // named no transaction: it came before any head.
    Stream.mapAccumEffect(
      (): Said => ({ unnamed: 0, unread: Result.isFailure(first) ? 1 : 0 }),
      heard,
    ),
    firstOf,
  );
});

/** How a handle ended: its receipts, and what its signer says of a revert when it says there is one. */
interface Ended {
  readonly receipts: ReadonlyArray<Receipt.Receipt>;
  readonly reverted?: Pick<Extract<Handle.Status, { readonly _tag: "reverted" }>, "call" | "data">;
}

/** A handle: its signer says where it stands, then the node gives the receipts. */
const bySigner = Effect.fnUntraced(function* (
  handle: Handle,
  confirmations: Options["confirmations"],
): Effect.fn.Return<
  Ended,
  SignerError | TxDropped | Transport.Error,
  Sender | Transport.Transport | Scope.Scope
> {
  const signer = yield* Sender;
  // What the signer says, or why it could not. A wallet that does not know the batch never
  // will: that one fails the wait at once.
  const answer = Effect.flatMap(Effect.result(signer.status(handle)), (result) =>
    Result.isFailure(result) && result.failure.reason === "UnknownBatch"
      ? Effect.fail(result.failure)
      : Effect.succeed(result),
  );
  // Asked first, once: a batch that is settled needs no head to be known.
  const first = yield* answer;
  const outcome =
    Result.isSuccess(first) && isSettled(first.success)
      ? first.success
      : yield* atHeads(answer, first);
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
  return outcome._tag === "reverted" ? { receipts, reverted: outcome } : { receipts };
});

/**
 * How long a signer has to name another transaction, once the node saw something else take the
 * nonce of one it had named. A wallet that sends through an account of its own may have put the
 * calls in that one.
 */
const LAST_WORD = "10 seconds";

/**
 * A handle whose signer named its transactions as it took the calls. Their receipts are asked for
 * first. While one is missing, the node follows them and the signer is asked too, since either may
 * be the only one that knows:
 *
 * ```text
 * the wallet is on a phone, and closed          the node has the receipts
 * the user sped the batch up in the wallet      the node finds what took the nonce. The wallet
 *                                               may look for the first hash, and say "pending"
 * the calls went out in another transaction,    the signer names it
 * or where the node does not see them
 * ```
 *
 * A signer that cannot say leaves it to the node. A node that never heard of the transactions, or
 * no longer knows them, leaves it to the signer.
 */
const ofNamed = Effect.fnUntraced(function* (
  handle: Handle,
  hashes: ReadonlyArray<Hash.Hash>,
  confirmations: Options["confirmations"],
) {
  const named = begin(hashes.map((hash) => followed(hash)));
  const upTo = (begun: ReadonlyArray<Followed>) =>
    Effect.map(finish(begun, confirmations), (receipts): Ended => ({ receipts }));
  const begun = yield* named;
  if (isMined(begun)) return yield* upTo(begun);
  const byNode = Fiber.join(yield* Effect.forkScoped(upTo(begun)));
  return yield* Effect.raceFirst(
    bySigner(handle, confirmations).pipe(
      Effect.catchTags({
        SignerError: () => byNode,
        // What is in a block was not given up. Uniswap Wallet says so of a batch that reverted.
        TxDropped: (error) =>
          Effect.flatMap(named, (now) => (isMined(now) ? upTo(now) : Effect.fail(error))),
      }),
    ),
    Effect.catchTag(byNode, "TxDropped", (error) =>
      error.replacedBy === undefined ? Effect.never : Effect.delay(Effect.fail(error), LAST_WORD),
    ),
  );
});

/** A handle, up to its receipts. A revert is the failure, with what its signer and the node say of it. */
const ofHandle = Effect.fnUntraced(function* (
  handle: Handle,
  source: Source,
  confirmations: Options["confirmations"],
) {
  const { hashes = [] } = handle;
  const ended: Ended =
    hashes.length === 0
      ? yield* bySigner(handle, confirmations)
      : yield* ofNamed(handle, hashes, confirmations);
  const { receipts } = ended;
  // Its transactions are not one per call: which call reverted is the signer's to say.
  const { call, data } = ended.reverted ?? {};
  // A signer that says what it reverted with is believed, and nothing is run again.
  if (data === undefined) yield* succeeded(receipts, source, () => call);
  if (ended.reverted === undefined) return receipts;
  // Here with no data when the signer says it reverted and no receipt does: nothing says why.
  return yield* reverted({ call, data }, source, receipts);
}, Effect.scoped);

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
  TxReverted<unknown> | TxDropped | SignerError | Transport.Error,
  Sender | Transport.Transport
> =>
  pending._tag === "Handle"
    ? ofHandle(pending, source, confirmations)
    : ofHashes(pending, source, confirmations);

/**
 * What was submitted is on a chain, and is waited for on that chain: a pending read back from
 * storage is where a transport of another one is in context.
 */
const onItsChain = ({ chainId }: Pending) =>
  Effect.flatMap(transportChainId, (actual) =>
    actual === chainId
      ? Effect.void
      : Effect.fail(
          new TransportUnknownChain({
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
    TxReverted<InstanceType<Errors[number]>> | TxDropped | TransportUnknownChain | Transport.Error,
    Transport.Transport
  >;
  <const Errors extends ReadonlyArray<new (value: any) => unknown> = readonly []>(
    pending: Pending,
    options?: WaitOptions<Errors>,
  ): Effect.Effect<
    ReadonlyArray<Receipt.Receipt>,
    | TxReverted<InstanceType<Errors[number]>>
    | TxDropped
    | TransportUnknownChain
    | SignerError
    | Transport.Error,
    Sender | Transport.Transport
  >;
} = (pending: Hash.Hash | Pending, given: Options = {}): Effect.Effect<any, any, any> =>
  // A signer is needed for a handle alone, which the signatures say.
  Effect.flatMap(Said, ({ confirmations }): Effect.Effect<any, any, any> => {
    const options: Options =
      confirmations === undefined || given.confirmations !== undefined
        ? given
        : { ...given, confirmations };
    const errors = options.errors ?? [];
    if (typeof pending !== "string") {
      return Effect.andThen(onItsChain(pending), settled(pending, { errors }, options));
    }
    // A hash from anywhere: one transaction, which is no call of a list, and on no chain it says.
    return follow([followed(pending)], options.confirmations).pipe(
      Effect.flatMap((receipts) => succeeded(receipts, { errors }, () => undefined)),
      Effect.map(([receipt]) => receipt),
    );
  });
