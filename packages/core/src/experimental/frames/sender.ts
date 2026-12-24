/**
 * The `Sender` of an account whose transactions are frame transactions.
 *
 * ```text
 * submit   refused before anything is asked: `Tx.delegate`, a deployment, more calls than one
 *          transaction takes, a capability, a field a frame transaction has no place for
 *          the transaction before it, of this signer, is waited for: an account has one waiting.
 *          One the node lost is sent to it again. One that a `Tx.Broadcast` of yours took is
 *          not: the node was never given it
 *          [expiry, verify, the calls]                                        prepare.ts
 *          the proofs, then eth_sendRawTransaction
 *                             → a handle: { kind: "eip8141", id: the hash }
 * status   its receipt        → included, or reverted with the call that failed, and its data
 *          in no block        → pending while the node has it, or takes it again, and for as long
 *                               as a `Tx.Broadcast` of yours took it
 *                             → dropped once its nonce is taken, or its time is over
 *          nobody has it      → pending, then "UnknownBatch": at 3 looks in a row, and for two
 *                               minutes. The wait ends as `Tx.Lost`, as that of a key does
 *            sent here        the node refuses its bytes, or does not say whether it takes them
 *            replaced here    the same of what was sent in its place
 *            sent by another  the node does not know it: after a reload, for one
 *            program
 * ```
 */
import { Clock, DateTime, Effect, Predicate, Result, Semaphore, Stream } from "effect";
import type * as Call from "../../call/Call.ts";
import * as RpcError from "../../errors/RpcError.ts";
import { ask } from "../../internal/ask.ts";
import { required } from "../../internal/capability.ts";
import { chainId as transportChainId } from "../../internal/chainId.ts";
import { setIn } from "../../internal/fields.ts";
import type * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { getBlockByNumber } from "../../rpc/namespaces/eth/blocks.ts";
import { sendRawTransaction } from "../../rpc/namespaces/eth/sending.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import { SignerError } from "../../signer/errors.ts";
import { irreplaceable } from "../../signer/irreplaceable.ts";
import { Reverted } from "../../signer/Estimate.ts";
import { Broadcast } from "../../signer/local/broadcast.ts";
import { deliver, heardAgain, isLost } from "../../signer/local/deliver.ts";
import { onChain } from "../../signer/onChain.ts";
import * as Refusals from "../../signer/refusals.ts";
import { failed, holds } from "../../signer/local/signs.ts";
import type { Capabilities, Sender } from "../../signer/service.ts";
import { isGone, isRateLimited } from "../../transport/failures.ts";
import { type Error, Transport } from "../../transport/service.ts";
import { TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import { FORGOTTEN, isSure, seen, type Sign } from "../../tx/wait/signs.ts";
import { first, ticks } from "../../tx/wait/ticks.ts";
import * as Frame from "../Frame.ts";
import type { Account, Options } from "../FrameSigner.ts";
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

const unsupported = (reason: TxUnsupported["reason"], message: string) =>
  Effect.fail(new TxUnsupported({ reason, message }));

/** What the rules of the text refuse. Too much gas for one transaction may do for several. */
const unsendable = (calls: number) => (error: FrameTxInvalid) =>
  unsupported(error instanceof FrameTxTooLarge && calls > 1 ? "atomic" : "signing", error.message);

/** The fields a transaction has one of, whatever its calls say. */
const shared = ["nonce", "maxFeePerGas", "maxPriorityFeePerGas"] as const;

/** How long a chain may give no block before the node is asked again all the same. */
const QUIET = "4 seconds";

/** What the node could not say, as the failure of the signer that asked. */
const unreadable = (error: FrameTxInvalid | Error) =>
  new SignerError({
    reason: "Unknown",
    message: error.message,
    ...(error._tag === "RpcError" && { cause: error }),
  });

/** What a signer remembers of a transaction it sent. */
interface Sent {
  readonly hash: Hash.Hash;
  readonly chainId: number;
  readonly nonce: bigint;
  /** The last second it may be in a block. */
  readonly until: bigint | undefined;
  /**
   * Its bytes, for a node that loses them. Absent once they may not go out again: they are not
   * known to have left, they went elsewhere, something else was sent at their nonce, or the program
   * was told that it is over.
   */
  raw: Hex.Hex | undefined;
  /** Whether a `Tx.Broadcast` of the program took it: the node may never see it. */
  isElsewhere: boolean;
}

/** Whether what is signed goes to the node of the transport. A program may send it elsewhere. */
const toTheNode = Effect.map(Broadcast, ({ send }) => send === sendRawTransaction);

/** The node does not have a transaction, no block does, and its nonce is free. */
interface Absent {
  readonly _tag: "absent";
  /** Whether the node said that it does not take it again. With no answer, it may have it now. */
  readonly isRefused: boolean;
  /** In which words, when it was sent it again. */
  readonly refusal?: RpcError.RpcError | undefined;
}

/** Nobody can say what becomes of a transaction any more. */
const lost = (hash: Hash.Hash, sent: Sent | undefined, { refusal }: Absent) =>
  new SignerError({
    reason: "UnknownBatch",
    message:
      sent === undefined
        ? `The node does not know the frame transaction ${hash}, and this signer did not send it`
        : `The node does not have the frame transaction ${hash}${refusal === undefined ? "" : `, and refuses it now: ${refusal.message.replace(/\.+$/, "")}`}. To send its calls again and never pay twice, send them at its nonce: Tx.fields({ nonce: ${sent.nonce} })`,
    ...(refusal !== undefined && { cause: refusal }),
  });

/** The transactions of a signer on one transport. */
interface Lane {
  /** Held by the one that waits for the transaction before it. */
  readonly turn: Semaphore.Semaphore;
  /** Held from the nonce to the answer of the node. */
  readonly lock: Semaphore.Semaphore;
  readonly sent: Map<Hash.Hash, Sent>;
  /** Those that were absent at the last look, and since when. */
  readonly absent: Map<Hash.Hash, Sign>;
  /** The one at the highest nonce, which the next one waits for. */
  last: Sent | undefined;
}

export const sender = (account: Account, { expiresIn }: Options = {}): Sender["Service"] => {
  const { address, proofs } = account;
  const held = holds(address);

  const lanes = new WeakMap<Transport["Service"], Lane>();
  const lane = Transport.useSync((transport) => {
    const known = lanes.get(transport);
    if (known !== undefined) return known;
    const one = Semaphore.makeUnsafe;
    const made: Lane = {
      turn: one(1),
      lock: one(1),
      sent: new Map(),
      absent: new Map(),
      last: undefined,
    };
    lanes.set(transport, made);
    return made;
  });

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
        "creation",
        "A frame transaction calls contracts, and creates none: deploy through a factory, such as the deterministic deployer",
      );
    }
    const room = MAX_FRAMES - proofs.length - (expiresIn === undefined ? 1 : 2);
    if (calls.length > room) {
      return unsupported(
        "atomic",
        `A frame transaction of this account takes ${room} calls, and these are ${calls.length}`,
      );
    }
    const stray = fields.flatMap(setIn).find((key) => !placed.includes(key));
    if (stray !== undefined) {
      return unsupported("signing", `A frame transaction has no place for ${stray}`);
    }
    const two = shared.find(
      (key) => new Set(fields.map((each) => each[key]).filter(Predicate.isNotUndefined)).size > 1,
    );
    return two === undefined
      ? Effect.void
      : unsupported("atomic", `A frame transaction has one ${two}, and these calls set several`);
  };

  /** The transaction of the calls, signed: its bytes, and its hash. */
  const made = (calls: ReadonlyArray<Call.Encoded>, fields: ReadonlyArray<Tx.Fields>) =>
    Effect.gen(function* () {
      const { before, frames } = yield* framed(calls, fields);
      // one transaction has one nonce and one price: those of the first call that sets one
      const said = <K extends keyof Tx.Fields>(key: K): Tx.Fields[K] =>
        fields.find((each) => each[key] !== undefined)?.[key];
      const nonce = said("nonce");
      const transaction = yield* prepared({
        sender: address,
        proofs,
        frames: [...before, ...frames],
        nonce: nonce === undefined ? undefined : BigInt(nonce),
        maxFeePerGas: said("maxFeePerGas"),
        maxPriorityFeePerGas: said("maxPriorityFeePerGas"),
      }).pipe(
        // a call is counted among the calls, and not among the frames
        Effect.catchTag("EstimateReverted", (found) =>
          Effect.fail(new Reverted({ call: (found.call ?? 0) - before.length, data: found.data })),
        ),
      );
      const bytes = encode(yield* signed(transaction));
      const { 32: hash } = yield* Effect.fromResult(hashes(transaction));
      const until = expiresIn === undefined ? undefined : BigInt(before[0]!.data);
      return { raw: Hex.fromBytes(bytes), hash, nonce: transaction.nonce, until };
    }).pipe(
      Effect.catchTag("FrameTxInvalid", unsendable(calls.length)),
      // "gas" means one at a time to `Tx.send`. No node measures a frame another way, so the call
      // would be refused alone too, once those before it are paid
      Effect.mapError((error) =>
        error instanceof TxUnsupported && error.reason === "gas" && calls.length > 1
          ? new TxUnsupported({ reason: "signing", message: error.message })
          : error,
      ),
    );

  /** Whether what is not in a block will never be: its nonce is taken, or its time is over. */
  const over = ({ nonce, until }: Sent) =>
    Effect.gen(function* () {
      if (BigInt(yield* ask(getTransactionCount(address, "latest"))) > nonce) return true;
      if (until === undefined) return false;
      const block = yield* ask(getBlockByNumber("latest", false));
      return block !== null && block.timestamp > until;
    });

  /** Sends the bytes the node lost to it again, when they may go out. `undefined`: it has them. */
  const again = Effect.fnUntraced(function* ({
    raw,
    hash,
  }: Sent): Effect.fn.Return<Absent | undefined, never, Transport> {
    if (raw === undefined) return { _tag: "absent", isRefused: true };
    const answer = yield* Effect.result(heardAgain(ask(sendRawTransaction(raw))));
    yield* Effect.logDebug(`The node no longer had ${hash}, and was sent it again`);
    if (Result.isSuccess(answer)) return undefined;
    const { failure } = answer;
    // with no answer nothing is known, and the next look asks again
    if (isLost(failure) || isRateLimited(failure) || isGone(failure)) {
      return { _tag: "absent", isRefused: false };
    }
    const refusal = Refusals.of(failure);
    // it has it, or a block does: any other refusal says that it does not take it
    if (refusal === "alreadyKnown" || refusal === "nonceTooLow") return undefined;
    const said = failure._tag === "RpcError" ? failure : undefined;
    return { _tag: "absent", isRefused: true, refusal: said };
  });

  /** What was sent in the place of a transaction, after it, and may be mined there. */
  const inPlaceOf = (mine: Lane, { hash, nonce, chainId }: Sent): Sent | undefined => {
    const all = [...mine.sent.values()];
    return all
      .slice(all.findIndex((each) => each.hash === hash) + 1)
      .find(
        (each) =>
          each.nonce === nonce &&
          each.chainId === chainId &&
          (each.raw !== undefined || each.isElsewhere),
      );
  };

  /** Where a transaction stands. `sent`: this signer sent it. */
  const standing: (
    mine: Lane,
    hash: Hash.Hash,
    sent: Sent | undefined,
  ) => Effect.Effect<Tx.Handle.Status | Absent, FrameTxInvalid | Error, Transport> =
    Effect.fnUntraced(function* (mine, hash, sent) {
      const found = yield* Known.mined(hash);
      if (found === null) {
        if (yield* Known.has(hash)) return { _tag: "pending" };
        if (sent === undefined) return { _tag: "absent", isRefused: true };
        if (!(yield* over(sent))) {
          if (sent.isElsewhere) return { _tag: "pending" };
          // one of the two is mined at that nonce, and says what became of the other
          const other = inPlaceOf(mine, sent);
          if (other === undefined) return (yield* again(sent)) ?? { _tag: "pending" };
          const instead = yield* standing(mine, other.hash, other);
          // the words of a refusal are of the other one
          return instead._tag === "absent"
            ? { _tag: "absent", isRefused: instead.isRefused }
            : { _tag: "pending" };
        }
        // its own block may have come in between: it is what took the nonce then
        return (yield* Known.has(hash)) ? { _tag: "pending" } : { _tag: "dropped" };
      }
      const { transaction, receipt } = found;
      if (receipt.status !== "reverted") return { _tag: "included", hashes: [hash] };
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

  /** Returns once a transaction is in a block, will never be, or is lost: another may go then. */
  const past = (mine: Lane, sent: Sent) => {
    const gone = standing(mine, sent.hash, sent).pipe(
      Effect.map((status) =>
        status._tag === "absent" ? status.isRefused : status._tag !== "pending",
      ),
      // it is in a block, in a shape of a later text: what cannot be read is not in the way
      Effect.catchTag("FrameTxInvalid", () => Effect.succeed(true)),
    );
    return Effect.flatMap(gone, (now) =>
      now
        ? Effect.void
        : first(
            ticks(QUIET).pipe(
              Stream.mapEffect(() => gone),
              Stream.filter(Boolean),
            ),
          ),
    );
  };

  /**
   * Hands a transaction to the node, and remembers it from before it leaves: a program that is
   * interrupted may have sent it.
   */
  const send = Effect.fnUntraced(function* (
    mine: Lane,
    chainId: number,
    { raw, hash, nonce, until }: Effect.Success<ReturnType<typeof made>>,
  ) {
    const { last } = mine;
    // what waits at this nonce does not go out again, unless the node refuses this one
    const others = [...mine.sent.values()]
      .filter((each) => each.nonce === nonce && each.chainId === chainId)
      .map((each) => ({ each, raw: each.raw }));
    for (const { each } of others) each.raw = undefined;
    const sent: Sent = { hash, chainId, nonce, until, raw: undefined, isElsewhere: false };
    mine.sent.set(hash, sent);
    if (last === undefined || last.chainId !== chainId || last.nonce <= nonce) mine.last = sent;
    // a failure says that nothing went out. In doubt, the hash: a wait says what became of it
    yield* Effect.tapError(deliver({ raw, hash }), () =>
      Effect.sync(() => {
        mine.sent.delete(hash);
        mine.last = last;
        for (const { each, raw } of others) {
          each.raw = raw;
          mine.sent.set(each.hash, each);
        }
      }),
    );
    if (yield* toTheNode) sent.raw = raw;
    else sent.isElsewhere = true;
    return hash;
  });

  const fieldsOf = (
    calls: ReadonlyArray<Call.Encoded>,
    given: Tx.Fields | ReadonlyArray<Tx.Fields> | undefined,
  ) => calls.map((_, index): Tx.Fields => (Array.isArray(given) ? given[index] : given) ?? {});

  return {
    accounts: Effect.succeed([address]),
    capabilities: (asked) => Effect.as(held(asked), capabilities),
    replace: irreplaceable("submit it again at its nonce, with more fees in `fields`"),
    submit: Effect.fnUntraced(function* ({ calls, from, chainId, delegate, ...request }) {
      if (delegate !== undefined) {
        return yield* unsupported(
          "signing",
          `A frame transaction has no place for an authorization, so its account does not take the code of ${delegate.address}: Tx.delegate is for a signer whose key sends an ordinary transaction`,
        );
      }
      yield* held(from);
      const fields = fieldsOf(calls, request.fields);
      yield* refused(calls, fields);
      const lacking = required(request.capabilities);
      if (lacking !== undefined) {
        return yield* unsupported(
          "capability",
          `A frame transaction signed here has no capability "${lacking}"`,
        );
      }
      yield* onChain(chainId);
      const mine = yield* lane;
      const sending = Effect.fnUntraced(function* (waits: boolean) {
        for (;;) {
          // once no other is on its way to the node: the state of one that is says nothing
          const last = yield* Semaphore.withPermit(mine.lock)(Effect.sync(() => mine.last));
          if (waits && last?.chainId === chainId) yield* past(mine, last);
          const hash = yield* Effect.gen(function* () {
            // another one was sent at its nonce in the meantime: that one is waited for
            if (waits && mine.last !== last) return undefined;
            return yield* send(mine, chainId, yield* made(calls, fields));
          }).pipe(Semaphore.withPermit(mine.lock));
          if (hash !== undefined) return hash;
        }
      });
      // a nonce that is set is the one of a transaction to replace: nothing to wait for
      const hash = yield* fields.some(({ nonce }) => nonce !== undefined)
        ? sending(false)
        : Semaphore.withPermit(mine.turn)(sending(true));
      return { _tag: "Handle", kind: KIND, id: hash, from, chainId };
    }),
    status: Effect.fnUntraced(function* ({ kind, id }) {
      const hash = id as Hash.Hash;
      if (kind !== KIND) {
        return yield* failed("UnknownBatch", `This signer knows no handle of the kind "${kind}"`);
      }
      const mine = yield* lane;
      const { sent, absent } = mine;
      const known = sent.get(hash);
      const status = yield* Effect.mapError(standing(mine, hash, known), unreadable);
      if (status._tag === "absent") {
        const now = yield* Clock.currentTimeMillis;
        const sign = seen(absent.get(hash), now);
        absent.set(hash, sign);
        // the program may still replace it, and the node may still take it, or be a block behind
        if (!isSure(sign, now, FORGOTTEN)) return { _tag: "pending" };
      } else {
        absent.delete(hash);
        if (status._tag === "pending") return status;
      }
      // the program is told how it ended: it may sign another, and these bytes do not go out again
      if (known !== undefined) known.raw = undefined;
      if (status._tag === "absent") return yield* lost(hash, known, status);
      if (status._tag !== "dropped") sent.delete(hash);
      return status;
    }),
    signTransaction: Effect.fnUntraced(function* (asked, call, fields) {
      yield* held(asked);
      yield* refused([call], [fields]);
      const chainId = yield* transportChainId;
      const { raw, hash, nonce } = yield* made([call], [fields]).pipe(
        // as a node answers when it is asked for the gas of a call that reverts
        Effect.catchTag("EstimateReverted", ({ data }) =>
          Effect.fail(RpcError.fromWire({ code: 3, message: "execution reverted", data })),
        ),
      );
      return { raw, hash, nonce: Number(nonce), from: address, chainId };
    }),
  };
};
