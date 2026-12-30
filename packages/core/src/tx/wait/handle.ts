/**
 * Waiting for a handle: its signer says where it stands, then the node gives the receipts.
 *
 * ```text
 * the signer            Sender.status(handle) first, then at every head
 *   pending             asked again at the next head, or after 4 seconds without one
 *   cannot say          the same. 3 answers in a row, the first included, and for a minute
 *                       → that SignerError. UnknownBatch, a wallet that does not know it, or
 *                       gave up on it: → TxLost, at once
 *   included, reverted  its transactions are waited for on the node, for the receipts and the depth
 *                       It may say which logs are of these calls: the receipt has those alone
 *     none named        asked again. 3 heads in a row, and for 10 seconds → SignerError
 *     reverted, and     → TxLost, unless the signer says which call reverted, or with what: it has
 *     none did          read that on the chain
 *     one is gone       asked again: what took it may have sent it in another transaction. The same
 *                       ones at 3 heads in a row, and for 10 seconds → TxLost
 *   dropped             asked again. The same 2 times in a row, and for 15 seconds → TxDropped,
 *                       once the transaction that took their place is as deep as asked, when the
 *                       signer names it. In the last block, not before there is another one, or
 *                       for a minute there is none. A reorg can undo that one: the signer then
 *                       says something else. The node has no receipt of it: as when it cannot say
 *
 * a handle with hashes  the node and the signer side by side, until one knows how it ended   ofNamed
 * ```
 */
import { Deferred, Effect, Fiber, Option, Result, Stream, Struct } from "effect";
import * as Block from "../../chain/Block.ts";
import * as Now from "../../internal/now.ts";
import { idIn } from "../../internal/quoted.ts";
import { Synced } from "../../internal/synced.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import { type SignerError, unknown } from "../../signer/errors.ts";
import { Sender } from "../../signer/service.ts";
import type * as Transport from "../../transport/service.ts";
import { type Known, reverted, type Source } from "../declared.ts";
import { TxDropped, TxLost } from "../errors.ts";
import type { Handle } from "../Tx.ts";
import type { Confirmations } from "./depth.ts";
import { type Ended, follow } from "./follow.ts";
import { isUnrun, type Own, ownOf } from "./own.ts";
import { isFinal, placeOf } from "./proof.ts";
import { succeeded } from "./reason.ts";
import { isSure, REPLACED, seen, type Sign, TOPMOST, UNNAMED, UNSAID } from "./signs.ts";
import { first as firstOf, ticks } from "./ticks.ts";

/** With no new head for that long, a signer is asked again: a wallet may say so after the block. */
const QUIET = "4 seconds";

/** What a signer answers of a handle: where it stands, or why it could not say. */
type Answer = Result.Result<Handle.Status, SignerError>;

/** A status that names transactions, or that says there will be none. */
type Settled = Exclude<Handle.Status, { readonly _tag: "Pending" }>;

/** The transactions a signer named, once one of them is gone. */
interface Gone {
  readonly hashes: ReadonlyArray<Hash.Hash>;
  /** What the wait fails with when the signer goes on naming them. */
  readonly lost: TxLost;
}

/**
 * The transactions of a handle are its signer's to replace: a bundler sends an operation again in
 * another one. That a nonce was taken is no proof here that the calls were not made.
 */
export const goneOf = (
  hashes: ReadonlyArray<Hash.Hash>,
  { lost, dropped }: Ended,
): Gone | undefined => {
  if (lost !== undefined) return { hashes, lost };
  if (dropped === undefined) return undefined;
  const reason = {
    _tag: "NonceTaken",
    ...Struct.pick(dropped, ["replacedBy"]),
    sameCalls: false,
  } as const;
  const known = Struct.pick(dropped, ["transaction", "receipts"]);
  return { hashes, lost: new TxLost({ reason, ...known }) };
};

/** Whether a signer names the transactions that are gone, and no other. */
const isGone = (hashes: ReadonlyArray<Hash.Hash>, gone: Gone | undefined): boolean =>
  gone !== undefined && hashes.every((hash) => gone.hashes.includes(hash));

/** What a signer is asked about, and how deep a transaction must be. */
interface Asked {
  readonly handle: Handle;
  readonly confirmations: Confirmations;
}

/** Something took the place of the calls, as a signer says it. */
interface Replaced {
  /** The transaction that did, when it names one. */
  readonly by: Hash.Hash | undefined;
  readonly sign: Sign;
  /** The last block of the chain, when that one is in it. */
  readonly last?: { readonly block: Hash.Hash; readonly sign: Sign };
}

/** What a signer said in the answers before, when that was nothing to act on. */
interface Heard {
  /** It could not say, or the node could not of the transaction it names. */
  readonly unsaid?: Sign | undefined;
  /** In a block, and it names no transaction, or those that are gone. */
  readonly unnamed?: Sign | undefined;
  readonly replaced?: Replaced | undefined;
}

const notNamed = ({ id }: Handle) =>
  unknown(
    `The signer says the calls of ${idIn(id)} are in a block, and names no transaction: there is no receipt to read`,
  );

const notThere = ({ id }: Handle, by: Hash.Hash) =>
  unknown(
    `The signer says that the transaction ${by} took the place of the calls of ${idIn(id)}, and the node has no receipt of it`,
  );

/**
 * One answer of a signer, and the status a wait acts on when it is one. A wallet may list the
 * receipts of a batch a moment after it says the batch is in: it is asked again. So it is when it
 * cannot say, until that lasts, and when it says that something took the place of the calls, until
 * no reorg is likely to undo that.
 */
const heard = Effect.fnUntraced(function* (
  { handle, confirmations }: Asked,
  gone: Gone | undefined,
  before: Heard,
  answer: Answer,
): Effect.fn.Return<
  readonly [Heard, ReadonlyArray<Settled>],
  SignerError | TxLost | Transport.Error,
  Transport.Transport
> {
  const now = yield* Now.now;
  const notSaid = (why: SignerError | Transport.Error) => {
    const unsaid = seen(before.unsaid, now);
    return isSure(unsaid, now, UNSAID)
      ? Effect.fail(why)
      : Effect.succeed([{ ...before, unsaid }, []] as const);
  };
  if (Result.isFailure(answer)) return yield* notSaid(answer.failure);
  const status = answer.success;
  if (status._tag === "Pending") return [{}, []];
  if (status._tag === "Dropped") {
    const { replacedBy: by } = status;
    const said = before.replaced?.by === by ? before.replaced : undefined;
    const replaced: Replaced = { by, sign: seen(said?.sign, now) };
    if (!isSure(replaced.sign, now, REPLACED)) {
      const isOver = by !== undefined && !said && (yield* isFinal(by, confirmations));
      return isOver ? [{}, [status]] : [{ replaced }, []];
    }
    if (by === undefined) return [{}, [status]];
    const found = yield* Effect.result(placeOf(by, confirmations));
    if (Result.isFailure(found)) return yield* notSaid(found.failure);
    const place = found.success;
    if (place === undefined) return yield* notSaid(notThere(handle, by));
    if (place._tag === "shallow") return [{ replaced }, []];
    if (place._tag === "settled") return [{}, [status]];
    const { block } = place;
    // a reorg may have put it in another block since the look before
    const last = {
      block,
      sign: seen(said?.last?.block === block ? said.last.sign : undefined, now),
    };
    return isSure(last.sign, now, TOPMOST)
      ? [{}, [status]]
      : [{ replaced: { ...replaced, last } }, []];
  }
  if (!(status.hashes.length === 0 || isGone(status.hashes, gone))) return [{}, [status]];
  const unnamed = seen(before.unnamed, now);
  if (!isSure(unnamed, now, UNNAMED)) return [{ unnamed }, []];
  return yield* gone?.lost ?? notNamed(handle);
});

/**
 * A handle: its signer says where it stands, then the node gives the receipts. `onNamed` is told
 * the transactions the signer names, before they are waited for.
 */
const bySigner = Effect.fnUntraced(function* (
  handle: Handle,
  source: Source,
  confirmations: Confirmations,
  onNamed: (hashes: ReadonlyArray<Hash.Hash>) => Effect.Effect<void> = () => Effect.void,
) {
  const signer = yield* Sender;
  const asked: Asked = { handle, confirmations };
  // What the signer says, or why it could not. A wallet that does not know the batch never
  // will: that one fails the wait at once.
  const ask = (
    receipts: ReadonlyArray<Receipt.Receipt>,
  ): Effect.Effect<Answer, TxLost, Transport.Transport> =>
    Effect.flatMap(Effect.result(signer.status(handle)), (result) =>
      Result.isFailure(result) && result.failure.reason._tag === "UnknownBatch"
        ? Effect.fail(
            new TxLost({ reason: { _tag: "UnknownBatch" }, receipts, cause: result.failure }),
          )
        : Effect.succeed(result),
    );
  // The heads are watched from the first one needed to the end of the wait: the stream of the
  // transport is not stopped and started again between the signer's answer and the receipts.
  const watch = yield* Effect.cached(
    Effect.forkScoped(Effect.ignore(Stream.runDrain(Block.watch))),
  );
  const atHeads = (before: Heard, gone?: Gone) =>
    Effect.andThen(
      watch,
      ticks(QUIET).pipe(
        Stream.mapEffect(() => ask(gone?.lost.receipts ?? [])),
        Stream.mapAccumEffect(
          () => before,
          (said, answer) => heard(asked, gone, said, answer),
        ),
        firstOf,
      ),
    );
  // Asked first, once: a batch that is settled needs no head to be known.
  const [before, [first]] = yield* Effect.flatMap(ask([]), (answer) =>
    heard(asked, undefined, {}, answer),
  );
  let status = first ?? (yield* atHeads(before));
  let mined: ReadonlyArray<Receipt.Receipt> = [];
  while (status._tag !== "Dropped") {
    const { hashes, receipts = [] } = status;
    yield* onNamed(hashes);
    const ended = yield* follow(
      hashes.map((hash) => ({ hash })),
      confirmations,
    ).pipe(
      // what the signer has just read is not asked for first
      Effect.provideService(Synced, {
        receipts: new Map(receipts.map((receipt) => [receipt.transactionHash, receipt])),
      }),
    );
    const gone = goneOf(hashes, ended);
    if (gone === undefined) return yield* settledAs(status, ended, source, handle);
    mined = gone.lost.receipts;
    status = yield* atHeads({}, gone);
  }
  const { kind, id } = handle;
  const { replacedBy } = status;
  return yield* new TxDropped({
    reason: { _tag: "Replaced" },
    ...(replacedBy !== undefined && { replacedBy }),
    handle: { kind, id },
    receipts: mined,
  });
}, Effect.scoped);

/** A bundle that reverted before it ran anything. Whoever signed again on it could pay twice. */
export const unrun = (places: Ended["receipts"], from: Address.Address): TxLost | undefined => {
  const receipts = places.flatMap((receipt) => receipt ?? []);
  const found = receipts.find((receipt) => isUnrun(receipt, from));
  if (found === undefined) return undefined;
  const message = `the transaction ${found.transactionHash} of its bundler reverted before it ran any call, and another one may have run them`;
  const cause = unknown(message);
  return new TxLost({ reason: { _tag: "UnknownBatch" }, receipts, cause });
};

/** A signer's word against the chain's. Whoever signed again on it could pay twice. */
const contradicted = (receipts: ReadonlyArray<Receipt.Receipt>) => {
  const [first, ...others] = receipts.map((receipt) => receipt.transactionHash);
  const named =
    others.length === 0
      ? `the transaction ${first} it names is a success`
      : `the transactions ${[first, ...others].join(", ")} it names are successes`;
  const message = `it says that the calls reverted, and ${named}`;
  const cause = unknown(message);
  return new TxLost({ reason: { _tag: "UnknownBatch" }, receipts, cause });
};

/** The receipts of a handle whose transactions are all in a block, or its revert. */
const settledAs = Effect.fnUntraced(function* (
  status: Exclude<Settled, { readonly _tag: "Dropped" }>,
  ended: Ended,
  source: Source,
  { from, kind }: Handle,
) {
  // The logs of others in the same transaction are not those of these calls.
  const { logs } = status;
  const own = ended.receipts.map(
    (receipt): Own | undefined =>
      receipt &&
      (logs === undefined
        ? ownOf(receipt, from)
        : { receipt: { ...receipt, logs: receipt.logs.slice(logs.from, logs.to) } }),
  );
  const found = own.map((one) => one?.receipt);
  const why = own.find((one) => one?.why !== undefined)?.why;
  // A wallet knows no more than the chain of a bundle that reverted as a whole. A Safe says it once it
  // has looked at what it ran.
  const lost = kind === "eip5792" && why === undefined ? unrun(found, from) : undefined;
  if (lost !== undefined) return yield* lost;
  // Its transactions are not one per call: which call reverted is the signer's to say, or that of
  // the account that ran them. What a wallet does not say, the chain may.
  const said: Known = status._tag === "Reverted" ? status : {};
  const { call, data, undone }: Known =
    said.call === undefined && said.data === undefined ? { ...said, ...why } : said;
  // A signer that says what it reverted with is believed, and nothing is run again.
  const receipts =
    data === undefined
      ? yield* succeeded(found, source, () => ({ call }), true)
      : found.flatMap((receipt) => receipt ?? []);
  if (status._tag === "Included" && data === undefined) return receipts;
  // The signer says that it reverted, and no receipt does. One that read it on the chain says more.
  if (call === undefined && data === undefined) return yield* contradicted(receipts);
  return yield* reverted({ call, data, undone }, source, receipts);
});

/** How long a signer has to name another transaction, once the nonce of one it named is taken. */
const LAST_WORD = "10 seconds";

/**
 * Whether another account sent one of them: a bundler, a relayer. How it ended says nothing of the
 * calls.
 */
export const isOthers = ({ receipts, sent = [] }: Ended, from: Address.Address): boolean =>
  [...receipts, ...sent].some((one) => one !== undefined && one.from !== from);

/**
 * A handle whose signer named its transactions as it took the calls. The node looks for them, and
 * the signer is asked as for any handle. The first to know how it ended says so.
 *
 * ```text
 * the node finds              then
 *   all of them in a block    their receipts, or the revert
 *   one of another account    it knows nothing of the calls: the signer alone says how they ended
 *   a nonce that is taken     the signer has 10 seconds to name another transaction, and the wait
 *                             is for that one. It names none → TxLost
 *   nothing                   it looks again. Once the signer gave up → TxLost
 *
 * a signer that cannot say, or gave up, leaves it to the node
 * ```
 */
const ofNamed = Effect.fnUntraced(function* (
  handle: Handle,
  hashes: ReadonlyArray<Hash.Hash>,
  source: Source,
  confirmations: Confirmations,
) {
  const elsewhere = yield* Deferred.make<void>();
  const asked = yield* Effect.forkScoped(
    bySigner(handle, source, confirmations, (named) =>
      named.every((hash) => hashes.includes(hash))
        ? Effect.void
        : Effect.asVoid(Deferred.succeed(elsewhere, undefined)),
    ),
  );
  const signer = Fiber.join(asked);
  const looking = Effect.gen(function* () {
    let sent: Ended["sent"];
    while (true) {
      const transactions = hashes.map((hash, index) => ({ hash, sent: sent?.[index] }));
      const ended = yield* follow(transactions, confirmations);
      if (isOthers(ended, handle.from)) return yield* signer;
      const gone = goneOf(hashes, ended);
      if (gone === undefined) {
        return yield* settledAs({ _tag: "Included", hashes }, ended, source, handle);
      }
      if (gone.lost.reason._tag === "NonceTaken") {
        const another = yield* Effect.timeoutOption(Deferred.await(elsewhere), LAST_WORD);
        return yield* Option.isSome(another) ? signer : gone.lost;
      }
      if (asked.pollUnsafe() !== undefined) return yield* gone.lost;
      // the nonce that was read, if one was: the node may have forgotten it since
      sent = ended.sent;
    }
  });
  const node = Fiber.join(yield* Effect.forkScoped(looking));
  return yield* Effect.raceFirst(
    Effect.catchTags(signer, { SignerError: () => node, TxLost: () => node }),
    node,
  );
}, Effect.scoped);

/** A handle, up to its receipts or its revert. */
export const ofHandle = (handle: Handle, source: Source, confirmations: Confirmations) =>
  handle.hashes === undefined || handle.hashes.length === 0
    ? bySigner(handle, source, confirmations)
    : ofNamed(handle, handle.hashes, source, confirmations);
