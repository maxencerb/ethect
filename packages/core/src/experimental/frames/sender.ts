/**
 * The `Sender` of an account whose transactions are frame transactions.
 *
 * ```text
 * submit   refused before anything is asked: `Tx.delegate`, a deployment, more calls than one
 *          transaction takes, a capability, a field a frame transaction has no place for
 *          what the signers of this account sent before is waited for: an account has one waiting.
 *          Its nonces are those of a signer with a key: `signer/local/counter.ts` says what is kept
 *          of each send, and `look.ts` what the node is sent again. A send fails, and sent nothing,
 *          when the node refuses the one before now, or does not say whether it has one that was cut
 *          [expiry, verify, the calls]                                        prepare.ts
 *          the proofs, then eth_sendRawTransaction
 *                             → a handle: { kind: "eip8141", id: the hash }
 * status   its receipt        → included, or reverted with the call that failed, and its data
 *          in no block        → pending while the node has it, or takes it again, and for as long
 *                               as a `Tx.Broadcast` of yours took it
 *          it never will be   → dropped, once that is proved. Two nodes at one address disagree: that
 *                               one of them does not have it proves nothing
 *            nonce taken      what a signer of this account sent at that nonce is in a block. Or
 *                               the nonce was taken at 2 looks, for ten seconds, and the block that
 *                               took it holds another transaction there: `tx/wait/replaced.ts`
 *            time over        24 seconds past its limit, a block after which its nonce is still
 *                               free: no later block takes it. A reorg may replace the last ones
 *          nobody has it      → pending, then `UnknownBatch`: at 3 looks in a row, and for two
 *                               minutes. The wait ends as `Tx.Lost`, as that of a key does
 *            sent here        the node refuses its bytes, or does not say whether it takes them
 *            replaced here    the same of what was sent in its place
 *            nonce taken      nobody can say by what: the node has no such block any more, or the
 *                               code of the account used it without a transaction
 *            sent by another  the node does not know it: after a reload, for one
 *            program
 * ```
 */
import { Clock, Data, DateTime, Effect, Predicate, Semaphore, Stream } from "effect";
import type * as Call from "../../call/Call.ts";
import { latest } from "../../chain/heads.ts";
import * as RpcError from "../../errors/RpcError.ts";
import { ask } from "../../internal/ask.ts";
import { required } from "../../internal/capability.ts";
import { chainId as transportChainId } from "../../internal/chainId.ts";
import { ofEach, setIn } from "../../internal/fields.ts";
import { withoutSync } from "../../internal/synced.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import { SignerError } from "../../signer/errors.ts";
import { irreplaceable } from "../../signer/irreplaceable.ts";
import { Reverted } from "../../signer/Estimate.ts";
import * as Counter from "../../signer/local/counter.ts";
import { handed } from "../../signer/local/handing.ts";
import * as Look from "../../signer/local/look.ts";
import { Nonces } from "../../signer/local/nonces.ts";
import { onChain } from "../../signer/onChain.ts";
import { failed, holds } from "../../signer/local/signs.ts";
import type { Capabilities, Sender } from "../../signer/service.ts";
import { unanswered } from "../../signer/unanswered.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import { takerOf } from "../../tx/wait/replaced.ts";
import { FORGOTTEN, isSure, seen, type Sign, TAKEN } from "../../tx/wait/signs.ts";
import { first, ticks } from "../../tx/wait/ticks.ts";
import * as Frame from "../Frame.ts";
import type { Account, Options } from "../FrameSigner.ts";
import type { Unsigned } from "../FrameTx.ts";
import { type FrameTxInvalid, FrameTxTooLarge } from "./errors.ts";
import { hashes } from "./hash.ts";
import * as Known from "./known.ts";
import { prepared } from "./prepare.ts";
import { MAX_FRAMES } from "./protocol.ts";
import { signed } from "./sign.ts";
import { reason } from "./simulate.ts";
import { encode } from "./wire.ts";

const KIND = "eip8141";

/** Every call in one transaction, all or nothing, and nobody is asked. */
const capabilities: Capabilities = {
  atomic: "supported",
  unattended: true,
  creates: false,
  all: {},
};

/** The transaction fields a frame transaction has a place for. */
const placed: ReadonlyArray<string> = [
  "nonce",
  "gas",
  "maxFeePerGas",
  "maxPriorityFeePerGas",
] satisfies ReadonlyArray<keyof Tx.Fields>;

const unsupported = (tag: TxUnsupported["reason"]["_tag"], message: string) =>
  Effect.fail(new TxUnsupported({ reason: { _tag: tag }, message }));

/** What the rules of the text refuse. Too much gas for one transaction may do for several. */
const unsendable = (calls: number) => (error: FrameTxInvalid) =>
  unsupported(error instanceof FrameTxTooLarge && calls > 1 ? "Atomic" : "Signing", error.message);

/** The fields a transaction has one of, whatever its calls say. */
const shared = ["nonce", "maxFeePerGas", "maxPriorityFeePerGas"] as const;

/** How long a chain may give no block before the node is asked again all the same. */
const QUIET = "4 seconds";

/** How often a send that waits for another one says so, in milliseconds. */
const SAID_EVERY = 60_000;

/**
 * How far past the limit of a transaction a block must be to say that it never will be mined, in
 * seconds: two slots of Ethereum. A reorg may put a block within the limit in the place of one past
 * it. Its nonce goes to the next send before that: only one of the two can be mined there.
 */
const SETTLED_AFTER = 24n;

/** Why a status could not be read: the transaction that is known may not be one either. */
const unreadable = (error: FrameTxInvalid | Error) =>
  error._tag === "FrameTxInvalid"
    ? new SignerError({ reason: { _tag: "Unknown" }, message: error.message })
    : unanswered(error);

/** What the counter of the account does not say of a transaction. */
interface Sent {
  readonly nonce: number;
  /** The last second it may be in a block. */
  readonly until: bigint | undefined;
}

/** What the signers of one account sent on one transport, beside its counter. */
interface Lane {
  readonly counter: Counter.Counter;
  /** Held by the one that waits for the transaction before it. */
  readonly turn: Semaphore.Semaphore;
  readonly sent: Map<Hash.Hash, Sent>;
  /** Those that were absent at the last look, and since when. */
  readonly absent: Map<Hash.Hash, Sign>;
  /** Those whose nonce was seen taken, and since when. */
  readonly taken: Map<Hash.Hash, Sign>;
  /** The nonce that is waited for while the node has nothing at it, and since when. */
  stuck: { readonly nonce: number; readonly since: number } | undefined;
}

const lanes = new WeakMap<Counter.Counter, Lane>();

/** The lane of an account: the same for each of its signers on the transport in context. */
const laneOf = (address: Address.Address, chainId: number) =>
  Effect.map(Counter.of(address, chainId), (counter): Lane => {
    const lane = lanes.get(counter) ?? {
      counter,
      turn: Semaphore.makeUnsafe(1),
      sent: new Map(),
      absent: new Map(),
      taken: new Map(),
      stuck: undefined,
    };
    lanes.set(counter, lane);
    return lane;
  });

/** How many nonces below what is mined a transaction is remembered: `counter.ts` keeps as many. */
const KEPT = 64;

/** Something else was sent since the account was seen with nothing that waits. */
class Overtaken extends Data.TaggedError("Overtaken") {}

/** The node does not have a transaction, no block does, and nobody can say what became of it. */
interface Absent {
  readonly _tag: "absent";
  /** In which words the node refuses it now. */
  readonly refusal?: RpcError.RpcError | undefined;
  /** Its nonce is taken, and by what is not known. */
  readonly isUsed?: boolean;
}

/** Nobody can say what becomes of a transaction any more. */
const lost = (hash: Hash.Hash, sent: Sent | undefined, { refusal, isUsed }: Absent) => {
  const refused =
    refusal === undefined ? "" : `, and refuses it now: ${refusal.message.replace(/\.+$/, "")}`;
  return new SignerError({
    reason: { _tag: "UnknownBatch" },
    message:
      sent === undefined
        ? `The node does not know the frame transaction ${hash}, and this signer did not send it`
        : isUsed
          ? `The node does not have the frame transaction ${hash}. Its nonce, ${sent.nonce}, is used, and the node does not say by what: it may be this one. Look for what its calls do before you send them again`
          : `The node does not have the frame transaction ${hash}${refused}. To send its calls again and never pay twice, send them at its nonce: Tx.fields({ nonce: ${sent.nonce} })`,
    ...(refusal !== undefined && { cause: refusal }),
  });
};

/**
 * What is missing at the nonce of the first transaction that is not mined, when the node has nothing
 * there. What a key has kept is sent again. What the program sent itself is not, nor what it gave to
 * a relay: when nobody said that it arrived, the node alone can show it.
 */
const missingAt = Effect.fnUntraced(function* (
  { missing, sent, counted }: Counter.Counter,
  nonce: number,
): Effect.fn.Return<Counter.Gap | undefined, Error, Transport> {
  if (missing?.nonce === nonce) return missing;
  const kept = sent.get(nonce);
  if (kept === undefined || kept.raw !== undefined || kept.isTaken) return undefined;
  if (counted.next > nonce) return undefined;
  const isThere = kept.hash !== undefined && (yield* Known.has(kept.hash));
  return isThere ? undefined : { nonce, isTheirs: true };
});

/** What a send waits for: the first transaction that is not mined. */
const waitedFor = ({ account, chainId, sent, cut }: Counter.Counter, count: number) => {
  const [first] = [...[...sent].map(([nonce, { hash }]) => ({ nonce, hash })), ...cut]
    .filter(({ nonce }) => nonce >= count)
    .sort((a, b) => a.nonce - b.nonce);
  const { nonce = count, hash } = first ?? {};
  return `A frame transaction of ${account} on chain ${chainId} waits to be sent: an account has one on its way at a time, and ${hash ?? "what your program sent"} (nonce ${nonce}) is in no block yet. To go on, send something with higher fees at that nonce, with fields: { nonce: ${nonce} }`;
};

/**
 * Returns once a transaction can be sent, with how many transactions of the account are mined: it
 * goes at that nonce, or above when nothing the signers of the account sent waits. What the node
 * forgot is sent to it again meanwhile. `waits.said` is when the program was last told that a send
 * waits.
 *
 * It fails once the node has had nothing for two minutes at the nonce that is waited for. A key that
 * signs ordinary transactions sends behind it, and its waits warn.
 */
const settled = (lane: Lane, waits: { said: number }) => {
  const { counter } = lane;
  const ready = (count: number) => {
    lane.stuck = undefined;
    return count;
  };
  const look = Effect.gen(function* () {
    // nothing was ever sent here
    if (!Counter.isWaiting(counter, 0)) return ready(0);
    const count = yield* Counter.minedBy(counter);
    yield* Look.expire(counter, count);
    if (!Counter.isWaiting(counter, count)) return ready(count);
    yield* Look.before(counter, [], false);
    // What was cut, and never reached the node, is in the way of nothing. And what waits above a
    // nonce that was given back waits for this one.
    if (!Counter.isWaiting(counter, count) || counter.holes.includes(count)) return ready(count);
    const now = yield* Clock.currentTimeMillis;
    const missing = yield* missingAt(counter, count);
    if (missing === undefined) lane.stuck = undefined;
    else if (lane.stuck?.nonce !== count) lane.stuck = { nonce: count, since: now };
    else if (now - lane.stuck.since >= FORGOTTEN.lasting) {
      return yield* Look.failure(counter, missing);
    }
    if (now - waits.said >= SAID_EVERY) {
      waits.said = now;
      yield* Effect.logWarning(
        missing === undefined ? waitedFor(counter, count) : Look.failure(counter, missing).message,
      );
    }
    return undefined;
  });
  return Effect.flatMap(look, (now) =>
    now !== undefined
      ? Effect.succeed(now)
      : first(
          ticks(QUIET).pipe(
            Stream.mapEffect(() => look),
            Stream.filter(Predicate.isNotUndefined),
          ),
        ),
  );
};

export const sender = (account: Account, { expiresIn }: Options = {}): Sender["Service"] => {
  const { address, proofs } = account;
  const held = holds(address);

  /** The frames of the calls, after those that come before them. */
  const framed = Effect.fnUntraced(function* (
    calls: ReadonlyArray<Call.Encoded>,
    fields: ReadonlyArray<Tx.Fields>,
  ) {
    const last = calls.length - 1;
    const deadline =
      expiresIn === undefined
        ? []
        : [Frame.expiry(DateTime.addDuration(yield* DateTime.now, expiresIn))];
    const before = [...deadline, Frame.verify(account.verify)];
    const frames = calls.map(({ to, data, value }, index): Frame.Draft => {
      const gas = fields[index]?.gas;
      return {
        mode: "sender",
        target: to,
        approves: "nothing",
        atomic: index < last,
        value,
        data,
        // one number was given, and there are two budgets
        ...(gas !== undefined && { gas: { execution: gas, state: gas } }),
      };
    });
    return { before, frames };
  });

  /** What these calls make impossible, before anything is asked or signed. */
  const refused = (
    calls: ReadonlyArray<Call.Encoded>,
    fields: ReadonlyArray<Tx.Fields>,
  ): Effect.Effect<void, TxUnsupported> => {
    if (calls.some(({ to }) => to === undefined)) {
      return unsupported(
        "Creation",
        "A frame transaction calls contracts, and creates none: deploy through a factory, such as the deterministic deployer",
      );
    }
    const room = MAX_FRAMES - proofs.length - (expiresIn === undefined ? 1 : 2);
    if (calls.length > room) {
      return unsupported(
        "Atomic",
        `A frame transaction of this account takes ${room} calls, and these are ${calls.length}`,
      );
    }
    const stray = fields.flatMap(setIn).find((key) => !placed.includes(key));
    if (stray !== undefined) {
      return unsupported("Signing", `A frame transaction has no place for ${stray}`);
    }
    const two = shared.find(
      (key) => new Set(fields.map((each) => each[key]).filter(Predicate.isNotUndefined)).size > 1,
    );
    return two === undefined
      ? Effect.void
      : unsupported("Atomic", `A frame transaction has one ${two}, and these calls set several`);
  };

  /** The transaction of the calls, but for its proofs and the nonce, which is 0 unless it is set. */
  const drafted = (calls: ReadonlyArray<Call.Encoded>, fields: ReadonlyArray<Tx.Fields>) =>
    Effect.gen(function* () {
      const { before, frames } = yield* framed(calls, fields);
      // one transaction has one price: that of the first call that sets one
      const said = <K extends keyof Tx.Fields>(key: K): Tx.Fields[K] =>
        fields.find((each) => each[key] !== undefined)?.[key];
      const transaction = yield* prepared({
        sender: address,
        proofs,
        frames: [...before, ...frames],
        nonce: BigInt(said("nonce") ?? 0),
        maxFeePerGas: said("maxFeePerGas"),
        maxPriorityFeePerGas: said("maxPriorityFeePerGas"),
      }).pipe(
        // a call is counted among the calls, and not among the frames
        Effect.catchTag("EstimateReverted", (found) =>
          Effect.fail(new Reverted({ call: (found.call ?? 0) - before.length, data: found.data })),
        ),
      );
      const until = expiresIn === undefined ? undefined : BigInt(before[0]!.data);
      return { transaction, until };
    }).pipe(
      Effect.catchTag("FrameTxInvalid", unsendable(calls.length)),
      // `Gas` means one at a time to `Tx.send`. No node measures a frame another way, so the call
      // would be refused alone too, once those before it are paid
      Effect.mapError((error) =>
        error instanceof TxUnsupported && error.reason._tag === "Gas" && calls.length > 1
          ? new TxUnsupported({ reason: { _tag: "Signing" }, message: error.message })
          : error,
      ),
    );

  /** A transaction at its nonce, signed: its bytes, and its hash. */
  const sign = (draft: Unsigned, nonce: number, calls: number) =>
    Effect.gen(function* () {
      const transaction = { ...draft, nonce: BigInt(nonce) };
      const raw = Hex.fromBytes(encode(yield* signed(transaction)));
      const { 32: hash } = yield* Effect.fromResult(hashes(transaction));
      return { raw, hash };
    }).pipe(Effect.catchTag("FrameTxInvalid", unsendable(calls)));

  /** Hands a transaction to the node, at a nonce nothing else takes. */
  const send = Effect.fnUntraced(function* (
    { counter, sent }: Lane,
    { transaction, until }: Effect.Success<ReturnType<typeof drafted>>,
    nonce: number,
    calls: number,
  ) {
    const signing = Effect.map(sign(transaction, nonce, calls), (signed) => {
      for (const [old, each] of sent) {
        if (each.nonce < counter.floor - KEPT) sent.delete(old);
      }
      sent.set(signed.hash, { nonce, until });
      return { ...signed, until };
    });
    // a wait for it reads its receipt itself: the node is not to hold its answer for one
    const { hash } = yield* withoutSync(handed<never>(Counter.at)(counter, nonce, signing));
    return hash;
  });

  /** The first of what the signers of the account sent at a nonce, but for one, that `is` so. */
  const otherAt = Effect.fnUntraced(function* (
    { counter, sent }: Lane,
    nonce: number,
    but: Hash.Hash,
    is: (hash: Hash.Hash) => Effect.Effect<boolean, Error, Transport>,
  ): Effect.fn.Return<Hash.Hash | undefined, Error, Transport> {
    const ours = [...sent].filter(([, each]) => each.nonce === nonce).map(([hash]) => hash);
    for (const hash of new Set([...Counter.hashesAt(counter, nonce), ...ours])) {
      if (hash !== but && (yield* is(hash))) return hash;
    }
    return undefined;
  });

  /** What the block that took a nonce has there. Nothing when the node cannot say. */
  const takenBy = (hash: Hash.Hash, nonce: number) =>
    Effect.gen(function* () {
      const head = yield* latest;
      if (head === undefined) return undefined;
      const taker = yield* takerOf(hash, { from: address, nonce }, undefined, head);
      return "transaction" in taker ? taker.transaction?.hash : undefined;
    }).pipe(
      // a node may be behind the one that said that the nonce is taken: the next look asks again
      Effect.orElseSucceed(() => undefined),
    );

  /**
   * Whether the time of a transaction is over for good: a block that is well past it, after which its
   * nonce is still free.
   */
  const isOver = Effect.fnUntraced(function* (
    { counter }: Lane,
    { nonce, until }: Sent,
  ): Effect.fn.Return<boolean, Error, Transport> {
    if (until === undefined) return false;
    const block = yield* latest;
    if (block === undefined || block.timestamp < until + SETTLED_AFTER) return false;
    const count = yield* ask(getTransactionCount(address, block.number)).pipe(
      // the node asked does not have that block: it says nothing
      Effect.catchTag("RpcError", () => Effect.undefined),
    );
    if (count === undefined || count > nonce) return false;
    Counter.expire(counter, nonce, block.timestamp);
    return true;
  });

  /** Where a transaction that is in no block stands. `sent`: this signer sent it. */
  const waiting = Effect.fnUntraced(function* (
    lane: Lane,
    hash: Hash.Hash,
    sent: Sent | undefined,
  ): Effect.fn.Return<Tx.Handle.Status | Absent, FrameTxInvalid | Error, Transport> {
    const { counter, taken } = lane;
    const isThere = yield* Known.has(hash);
    if (sent === undefined) return { _tag: isThere ? "pending" : "absent" };
    const { nonce } = sent;
    if (!isThere && (yield* Counter.minedBy(counter)) > nonce) {
      const ours = yield* otherAt(lane, nonce, hash, Known.isMined);
      const now = yield* Clock.currentTimeMillis;
      const sign = seen(taken.get(hash), now);
      taken.set(hash, sign);
      if (ours === undefined && !isSure(sign, now, TAKEN)) return { _tag: "pending" };
      const by = ours ?? (yield* takenBy(hash, nonce));
      if (by === undefined) return { _tag: "absent", isUsed: true };
      // its own block came in between, and its receipt comes too
      if (by === hash) return { _tag: "pending" };
      Counter.over(counter, { hash, nonce, became: "outrun", by });
      return { _tag: "dropped" };
    }
    if (yield* isOver(lane, sent)) return { _tag: "dropped" };
    // what the node forgot goes back to it: this one, or one below it
    yield* Look.ofWaits(counter);
    if (isThere) return { _tag: "pending" };
    const word = Counter.word(counter, { hash, nonce }, yield* Clock.currentTimeMillis);
    if (word === "here" || word === "elsewhere") return { _tag: "pending" };
    // one of the two is mined at that nonce, and says what became of the other
    const other = yield* otherAt(lane, nonce, hash, Known.has);
    return other === undefined ? { _tag: "absent", refusal: word } : { _tag: "pending" };
  });

  /** Where a transaction stands. The counter is told how it ended. */
  const standing = Effect.fnUntraced(function* (
    lane: Lane,
    hash: Hash.Hash,
    sent: Sent | undefined,
  ): Effect.fn.Return<Tx.Handle.Status | Absent, FrameTxInvalid | Error, Transport> {
    const found = yield* Known.mined(hash);
    if (found === null) return yield* waiting(lane, hash, sent);
    const { transaction, receipt } = found;
    if (lane.stuck !== undefined && lane.stuck.nonce <= Number(transaction.nonce)) {
      lane.stuck = undefined;
    }
    const isReverted = receipt.status === "reverted";
    Counter.over(lane.counter, {
      hash,
      nonce: Number(transaction.nonce),
      // the program is told that it is over, and may sign it again: it does not go out any more
      became: isReverted ? "outrun" : "mined",
    });
    if (!isReverted) return { _tag: "included", hashes: [hash] };
    const at = receipt.frames.findIndex(({ outcome }) => outcome === "failed");
    if (at === -1) return { _tag: "reverted", hashes: [hash] };
    const data = yield* reason(
      address,
      transaction.frames.slice(0, at + 1),
      receipt.blockNumber - 1n,
    );
    return {
      _tag: "reverted",
      hashes: [hash],
      call: transaction.frames.slice(0, at).filter(({ mode }) => mode === "sender").length,
      ...(data !== undefined && { data }),
    };
  });

  return {
    accounts: Effect.succeed([address]),
    capabilities: (asked) => Effect.as(held(asked), capabilities),
    replace: irreplaceable("submit it again at its nonce, with more fees in `fields`"),
    submit: Effect.fnUntraced(function* ({ calls, from, chainId, delegate, ...request }) {
      if (delegate !== undefined) {
        return yield* unsupported(
          "Signing",
          `A frame transaction has no place for an authorization, so its account does not take the code of ${delegate.address}: Tx.delegate is for a signer whose key sends an ordinary transaction`,
        );
      }
      yield* held(from);
      const fields = ofEach(calls, request.fields);
      yield* refused(calls, fields);
      const lacking = required(request.capabilities);
      if (lacking !== undefined) {
        return yield* unsupported(
          "Capability",
          `A frame transaction signed here has no capability "${lacking}"`,
        );
      }
      yield* onChain(chainId);
      const lane = yield* laneOf(address, chainId);
      const { counter, turn } = lane;
      const set = fields.find(({ nonce }) => nonce !== undefined)?.nonce;
      const sending = Effect.gen(function* () {
        const waits = { said: yield* Clock.currentTimeMillis };
        for (;;) {
          const count = yield* settled(lane, waits);
          // what another program sent is in the count of the node
          const [draft] = yield* Effect.all([drafted(calls, fields), Counter.read(counter)], {
            concurrency: "unbounded",
          });
          const next = Effect.fnUntraced(function* (nonce: number) {
            // at the first nonce that is not mined, it is what the others wait for
            if (nonce !== count && Counter.isWaiting(counter, count)) return yield* new Overtaken();
            return yield* send(lane, draft, nonce, calls.length);
          });
          // another one was sent in the meantime: that one is waited for
          const hash = yield* Effect.catchTag(
            Nonces.serial.use(address, chainId, next),
            "Overtaken",
            () => Effect.undefined,
          );
          if (hash !== undefined) return hash;
        }
      });
      // a nonce that is set is the one of a transaction to replace: nothing to wait for
      const hash = yield* set === undefined
        ? Semaphore.withPermit(turn)(sending)
        : Effect.flatMap(drafted(calls, fields), (draft) => send(lane, draft, set, calls.length));
      return { _tag: "Handle", kind: KIND, id: hash, from, chainId };
    }),
    status: Effect.fnUntraced(function* ({ kind, id, chainId }) {
      const hash = id as Hash.Hash;
      if (kind !== KIND) {
        return yield* failed(
          { _tag: "UnknownBatch" },
          `This signer knows no handle of the kind "${kind}"`,
        );
      }
      const lane = yield* laneOf(address, chainId);
      const { counter, sent, absent, taken } = lane;
      const known = sent.get(hash);
      const status = yield* Effect.mapError(standing(lane, hash, known), unreadable);
      if (status._tag !== "absent") {
        absent.delete(hash);
        if (status._tag !== "pending") taken.delete(hash);
        return status;
      }
      const now = yield* Clock.currentTimeMillis;
      const sign = seen(absent.get(hash), now);
      absent.set(hash, sign);
      // the program may still replace it, and the node may still take it, or be a block behind
      if (!isSure(sign, now, FORGOTTEN)) return { _tag: "pending" };
      // the program is told, and may sign it again: these bytes do not go out any more
      const became = status.isUsed ? "outrun" : "lost";
      Counter.over(counter, { hash, nonce: known?.nonce, became });
      taken.delete(hash);
      return yield* lost(hash, known, status);
    }),
    signTransaction: Effect.fnUntraced(function* (asked, call, fields) {
      yield* held(asked);
      yield* refused([call], [fields]);
      const chainId = yield* transportChainId;
      const { draft, nonce } = yield* Effect.all(
        {
          draft: drafted([call], [fields]),
          // the one the next send would take. It is not taken: nothing is sent
          nonce:
            fields.nonce === undefined
              ? Effect.flatMap(Counter.of(address, chainId), Counter.peek)
              : Effect.succeed(fields.nonce),
        },
        { concurrency: "unbounded" },
      ).pipe(
        // as a node answers when it is asked for the gas of a call that reverts
        Effect.catchTag("EstimateReverted", ({ data }) =>
          Effect.fail(RpcError.fromWire({ code: 3, message: "execution reverted", data })),
        ),
      );
      const { raw, hash } = yield* sign(draft.transaction, nonce, 1);
      return { raw, hash, nonce, from: address, chainId };
    }),
  };
};
