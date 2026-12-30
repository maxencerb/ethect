/**
 * A send that is made once, whatever happens to the program: `submit` and `wait` around a key of a
 * `Tx.Once`.
 *
 * ```text
 * there is, under the key         then
 *   nothing                       it is claimed, then the signer is asked: once/kept.ts
 *     calls that would be a       → TxUnsupported Atomic: one could be made, and the next one revert
 *     transaction each
 *     a wallet                    "Asked" is there until it answers, and what it gives is written in
 *                                 its place, before the wait. What has a name before it leaves, a
 *                                 batch, an operation or a transaction of a Safe, is there by then
 *       nobody waits any more     the limit or an interruption ended this, and its prompt is open.
 *                                 What it answers is written all the same, while the page or the
 *                                 program is there: what it sent, or nothing once it refused. So it is
 *                                 of a wallet that is asked for these calls. One that pays for a Safe,
 *                                 or that a signer of a program asks, is not heard
 *     a key of the program        "Unsigned" is there until it signs. What it signed is written in its
 *                                 place, and leaves only then
 *     refused: nothing was sent   what is there is removed. So it is when this is interrupted before the
 *                                 signer said that it asks somebody, or that something leaves
 *     the signer did not say      what is there stays, with what it was asked for when that has a name
 *   "Sent"                        nothing is signed: it is waited for. Its bytes, when they are there and
 *                                 the node has them not, are sent again. The operation of a smart
 *                                 account too, "Asked" or "Sent", when no bundler has it
 *       before they leave         what is there takes the id of this run. The one that signed may still
 *                                 be sending its own copy: refused, it would free a key whose payment
 *                                 is on its way. Freed already: nothing leaves, and the key is asked
 *                                 for again
 *     of other calls              → TxUnsupported OtherCalls
 *   "Reverted"                    a Safe is asked first: its owner signed, and that can still run
 *     somebody executed it        it is waited for, as what was sent
 *     its nonce is free           the same one is signed and sent again, at that nonce: one of them runs.
 *                                 What is there stays until it was sent
 *     another one took its nonce  it can never run, once that one is deep enough: these are signed anew
 *     nobody can say              → TxLost Unanswered
 *   "Unsigned"                    nothing was sent, and whoever wrote it may still be about to. Each
 *                                 signs, and one of them finds it there: the others take what that one sent
 *   "Asked"                       → TxLost Unanswered. Somebody looks, and calls `forget`. With what was
 *                                 to leave in it, that is waited for
 *   what cannot be read           → TxLost Unreadable. A later release may have written it: it stays
 *
 * then `onSent` runs              with what was sent, each time it is found there too, and the wait begins
 *                                 when it ends. Not with what a signer was only asked for
 *
 * the wait gives the receipts     what is there stays: asked again, the same receipts. A wallet may
 *                                 forget its batch, or another one be connected: the transactions of
 *                                 a handle are written beside it, and the node gives them then
 *   of the same call, under       two payments alike took one nonce, and the other one was mined. The
 *   another key                   fees of what was mined say it: internal/mark.ts. → TxDropped
 *   nothing of it was made        → TxReverted, TxDropped. It is removed. Of a Safe that says that it can
 *                                 still run, "Reverted" takes its place: internal/runs.ts
 *   anything else                 it stays
 *
 * with a `timeout`                one limit for the plan, the signer and the wait together
 * ```
 *
 * What is under a key is only replaced, or removed, as this run wrote it or read it there: another
 * one may have paid again since. Until the signer has answered, or this gave up, the scope of the claim
 * is open, and others who claim the key wait where the layer can make them.
 *
 * The fibers of one program that ask for a key together share one answer, a refusal too.
 */
import {
  Cause,
  Data,
  Deferred,
  Duration,
  Effect,
  Exit,
  identity,
  Option,
  Result,
  type Scope,
} from "effect";
import { about } from "../contract/internal/error.ts";
import { randomBytes } from "../crypto/random.ts";
import { TransportError } from "../errors/TransportError.ts";
import { type Alive, alive, stopped } from "../internal/alive.ts";
import { ask } from "../internal/ask.ts";
import { isOf } from "../internal/isOf.ts";
import { lone } from "../internal/beside.ts";
import { type Input, isCalls } from "../internal/calls.ts";
import { isOurs, type Left, leaves, type Listener } from "../internal/limit.ts";
import * as Mark from "../internal/mark.ts";
import { merge } from "../internal/merge.ts";
import * as Now from "../internal/now.ts";
import { onChain } from "../internal/onChain.ts";
import { Resends } from "../internal/resends.ts";
import { Runs } from "../internal/runs.ts";
import type * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import { getTransactionByHash } from "../rpc/namespaces/eth/transactions.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import { SignerError, unknown } from "../signer/errors.ts";
import { Broadcast } from "../signer/local/broadcast.ts";
import { sender } from "../signer/local/sender.ts";
import { Sender, type Signed } from "../signer/service.ts";
import type { TransportUnknownChain } from "../transport/unknownChain.ts";
import type * as Transport from "../transport/service.ts";
import { isOutcome, TxDropped, TxLost, TxOnceError, TxReverted, TxUnsupported } from "./errors.ts";
import { durationOf, limited, timedOut } from "./limited.ts";
import * as Kept from "./once/kept.ts";
import { Once } from "./once/service.ts";
import { checked } from "./onSigned.ts";
import { Options } from "./options.ts";
import type { send } from "./send.ts";
import { fromSigned } from "./signed.ts";
import { submit, together, wasChecked } from "./submit.ts";
import type {
  Failure,
  Handle,
  Pending,
  Sendable,
  SendOnceOptions,
  Step,
  SubmitCallsOptions,
} from "./Tx.ts";
import { unreadable } from "./unreadable.ts";
import { besideSend, isUnsent, saysLittle } from "./unsent.ts";
import { settled } from "./wait.ts";
import { checkedDepth } from "./wait/depth.ts";
import { knownOf } from "./wait/known.ts";
import { placed } from "./wait/proof.ts";

type Service = Once["Service"];
type Needs = Sender | Transport.Transport;
type Refusal = Failure<unknown> | TxOnceError | TransportUnknownChain;

/** The options, with what is left of the time limit in the place of the limit. */
interface Asked extends Omit<SendOnceOptions, "timeout" | "onSent"> {
  readonly left: Effect.Effect<Duration.Duration | undefined>;
  /** What the calls do. */
  readonly contents: Hash.Hash;
}

/** What was sent under a key, and the text that says it there. */
interface Sent {
  readonly text: string;
  readonly pending: Pending;
  /** Its bytes, when they may not have left. */
  readonly raw?: Hex.Hex | undefined;
  /** The transactions its receipts were of, when it is a handle that gave some. */
  readonly mined?: ReadonlyArray<Hash.Hash> | undefined;
  /** The same, once this run sends it again. */
  readonly mine?: string;
  /** Its signer was asked for it, and did not say that it sent it. */
  readonly isAsked?: boolean;
  /** It reverted, and could still run then. */
  readonly isReverted?: boolean;
}

/** What is left of a time limit that begins here, each time it is asked. */
const leftOf = Effect.fnUntraced(function* (timeout: Duration.Input | undefined) {
  if (timeout === undefined) return Effect.succeed(undefined);
  const end = (yield* Now.now) + Duration.toMillis(yield* durationOf(timeout));
  return Effect.map(Now.now, (now) => Duration.millis(Math.max(0, end - now)));
});

/** How long a store has for one write, once the signer was asked: the receipt waits for it. */
const PATIENCE = "10 seconds";

/** A write that nobody can give up, for as long as a store may take. */
const patiently = <A>(write: Effect.Effect<A, TxOnceError>): Effect.Effect<A, TxOnceError> =>
  Effect.timeoutOrElse(write, {
    duration: PATIENCE,
    orElse: () =>
      Effect.fail(
        new TxOnceError({
          message: "What was sent under the key was not written in ten seconds",
          cause: undefined,
        }),
      ),
  });

/** What a store refuses once the signer was asked is logged: what it holds is safe as it is. */
const later = (key: string, write: Effect.Effect<boolean, TxOnceError>): Effect.Effect<void> =>
  Effect.matchEffect(patiently(write), {
    onSuccess: (done) =>
      done
        ? Effect.void
        : Effect.logWarning(
            `"${key}" was freed, or something else is under it: what became of this payment is not written there`,
          ),
    onFailure: (error) =>
      Effect.logWarning(
        `The store refused what became of "${key}": Tx.sendOnce may sign nothing under that key until Tx.forget frees it`,
        error,
      ),
  });

const unheard = (key: string) => {
  const cause = unknown(
    `The wallet was asked for "${key}" already, and no answer of it is there: its prompt may still be open, or the program stopped before it answered. Once somebody looked and it was not sent, Tx.forget frees that key`,
  );
  return new TxLost({ reason: { _tag: "Unanswered" }, receipts: [], cause });
};

const unread = (key: string, text: string) =>
  unreadable(
    text,
    unknown(
      `What is under "${key}" cannot be read here, so nothing was signed: a newer version of ethect may have written it, or another program. Run the version that wrote it. Tx.forget leaves it there`,
    ),
  );

const otherCalls = (key: string, sent: Pending) =>
  new TxUnsupported({
    reason: { _tag: "OtherCalls", sent },
    message: `Other calls were sent under the key "${key}", and these were not. One key is one payment: another payment takes another key. Calls that hold a date, such as a deadline, are other calls each time they are made: make them once, and keep them`,
  });

const notAsOne = (key: string) =>
  new TxUnsupported({
    reason: { _tag: "Atomic" },
    message: `These calls would be a transaction each, and "${key}" is one payment: nothing was sent. Give each call a key of its own. A signer with a key of the program runs them as one with Delegation.batching`,
  });

/**
 * The one transaction that the calls are. Of two, the first can be made and the second revert: a key
 * that is free again then would have the first one paid twice, and one that stays, the second one never.
 */
const asOne = (key: string, input: Input, options: SubmitCallsOptions) =>
  together(input, options).pipe(
    Effect.mapError((error) =>
      error._tag === "TxUnsupported" && error.reason._tag === "Atomic" ? notAsOne(key) : error,
    ),
    Effect.filterOrFail(
      ({ atomic }) => atomic,
      () => notAsOne(key),
    ),
  );

/** Something else is under the key by now. What was signed here, or found there, did not leave. */
class Overtaken extends Data.TaggedError("Overtaken")<{}> {}

/** What was under a key, of these calls. `undefined`: nothing was sent, and they may be signed. */
const read = (
  { key, contents }: Asked,
  text: string,
  id: Hash.Hash,
): Effect.Effect<Sent | undefined, TxLost | TxUnsupported> => {
  const kept = Option.getOrUndefined(Kept.fromJson(text));
  if (kept === undefined) return Effect.fail(unread(key, text));
  if (kept._tag === "Unsigned") return Effect.undefined;
  if (kept.sent === undefined) return Effect.fail(unheard(key));
  if (kept.calls !== contents) return Effect.fail(otherCalls(key, kept.sent));
  const { _tag, sent: pending } = kept;
  if (_tag === "Reverted") return Effect.succeed({ text, pending, isReverted: true });
  const more = _tag === "Sent" ? { raw: kept.raw, mined: kept.mined } : { isAsked: true };
  return Effect.succeed({ text, pending, mine: Kept.toJson({ ...kept, id }), ...more });
};

/** It was sent, and nobody answers: not a failure that says nothing was. */
const unanswered = (pending: Pending, cause: NonNullable<TxLost["cause"]>) =>
  new TxLost({ reason: { _tag: "Unanswered" }, pending, receipts: [], cause });

/**
 * What to do of a transaction of a Safe that reverted, and that anybody could still execute then: a
 * nonce to send it again at, "never" to sign another one, or "sent" to wait for it as for any other.
 */
const standing = Effect.fnUntraced(function* (key: string, pending: Pending) {
  let runs: Runs | undefined;
  const { _tag } = yield* onChain(pending.chainId, `What was sent for "${key}"`, "ask for it").pipe(
    Effect.andThen(Sender.use(({ status }) => status(pending as Handle))),
    Effect.provideService(Runs, (id, now) => {
      if (id === (pending as Handle).id) runs = now;
    }),
    Effect.mapError((error) =>
      error._tag === "TransportUnknownChain" ? error : unanswered(pending, error),
    ),
  );
  if (typeof runs === "number") return runs;
  if (_tag === "Dropped" && runs === "never") return runs;
  if (_tag === "Included" || _tag === "Pending" || runs === "never") return "sent";
  return yield* unanswered(
    pending,
    new SignerError({
      reason: { _tag: "UnknownBatch" },
      message: `What was sent for "${key}" reverted, and something took its nonce since. Nobody can say yet whether it was the same payment, executed by somebody else: ask again in a few blocks`,
    }),
  );
});

/** Claims the key and asks the signer, or gives what was sent under it. */
const asking = Effect.fnUntraced(function* (
  once: Service,
  asked: Asked,
  input: Input,
  signsHere: boolean,
  restore: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>,
): Effect.fn.Return<Sent, Refusal | Overtaken, Needs | Scope.Scope> {
  const { key, left, contents: calls, ...given } = asked;
  const id = Hex.fromBytes(yield* randomBytes(32)) as Hash.Hash;
  const asks = Kept.toJson({ _tag: "Asked", id, calls });
  const mark = signsHere ? Kept.toJson({ _tag: "Unsigned", id, calls }) : asks;
  /** What may be under the key of what was written or read here: a write that failed may be there. */
  let there: ReadonlyArray<string> = [mark];
  /** Puts a text in the place of what is there. */
  const put = (text: string | undefined) =>
    Effect.gen(function* () {
      const before = there;
      if (text !== undefined) there = [...before, text];
      for (const was of before) {
        if (yield* once.swap(key, was, text)) {
          if (text !== undefined) there = [text];
          return true;
        }
      }
      return false;
    });
  /** What is there when this one sent nothing: what reverted, while it can still run. */
  let rest: string | undefined;
  // what was not written, or was freed by another one, is free
  const free = Effect.suspend(() => Effect.ignore(patiently(put(rest))));

  // whoever has the key may have it sent after this one gave up
  const claiming = Effect.andThen(leaves("unnamed"), once.claim(key, mark));
  const found = yield* limited(claiming, yield* left, (reached) =>
    Effect.fail(timedOut(reached)),
  ).pipe(
    restore,
    Effect.onError(() => free),
  );
  // a store that writes twice what it did not hear of finds its own
  let options = given;
  if (found !== undefined && found !== mark) {
    const sent = yield* read(asked, found, id);
    if (sent !== undefined && !sent.isReverted) return sent;
    there = [found];
    if (sent !== undefined) {
      const { pending } = sent;
      const now = yield* limited(standing(key, pending), yield* left, () =>
        Effect.fail(timedOut({ left: pending, receipts: [] })),
      ).pipe(restore);
      if (now === "sent") return sent;
      if (now !== "never") {
        // the same transaction of the Safe, and one of the two can run: what is there stays until
        // this one is sent
        rest = found;
        signsHere = false;
        options = { ...given, from: pending.from, fields: { nonce: now } };
      }
    }
    // A wallet taking over from a key must replace "Unsigned" before it is asked. Otherwise
    // whoever finds it while the prompt is open, or after a lost answer, can pay again.
    if (rest === undefined && (sent !== undefined || !signsHere)) {
      if (!(yield* Effect.onError(patiently(put(mark)), () => free))) return yield* new Overtaken();
    }
  }
  /** Whoever wrote that they are about to sign may still do: that this one sent nothing says little. */
  const told: typeof besideSend = there[0] === mark ? identity : besideSend;

  // nobody was asked for a signature yet
  const planned: Effect.Effect<Step<unknown, unknown>, Failure<unknown>, Needs> = Effect.flatMap(
    // a wallet that keeps no limit is asked nothing, not even what it can do
    Sender.use((signer) => checked(signer, options, sender(signer, options.from), "sent")),
    (from) => asOne(key, input, from === undefined ? options : { ...options, from }),
  );
  const step = yield* limited(planned, yield* left, (reached) =>
    Effect.fail(timedOut(reached)),
  ).pipe(
    restore,
    Effect.onError(() => free),
    told,
  );
  /** Whether somebody was asked, or something may have left. */
  let isAsked = false;
  /** Whether this was cut before that. What still runs of it, in a fiber of its own, asks nobody. */
  let isCut = false;
  const naming = (sent: Handle) => rest ?? Kept.toJson({ _tag: "Asked", id, calls, sent });
  /** A handle is there before what it names leaves: a program that stops finds it again. */
  const name = (sent: Handle) => later(key, put(naming(sent)));
  /** What is there of a signer that names nothing. */
  let unnamed = asks;
  /** Whether what is there has a name. */
  let isNamed = rest !== undefined;
  const keeps = (sent: Left) =>
    Effect.suspend(() => {
      if (typeof sent !== "string" && sent._tag === "Handle") {
        isNamed = true;
        return name(sent);
      }
      // a signer of a program may pay in another way once that one was refused
      if (sent !== "unnamed" || !isNamed) return Effect.void;
      isNamed = false;
      return later(key, put(unnamed));
    }).pipe(
      Effect.andThen(
        Effect.suspend(() => {
          if (isCut) return Effect.interrupt;
          isAsked = sent !== "nothing";
          return Effect.void;
        }),
      ),
    );
  // a signer of a program names nothing: it was given the id of the batch
  if (
    rest === undefined &&
    !signsHere &&
    step.atomic &&
    step.calls.length > 1 &&
    !isOurs(yield* Sender)
  ) {
    const { from, chainId } = step;
    const batch: Handle = { _tag: "Handle", kind: "eip5792", id, from, chainId };
    unnamed = naming(batch);
    yield* name(batch);
  }

  /** What the wallet answers. It comes once nobody waits for it too: its prompt stays open. */
  const answer = Deferred.makeUnsafe<Pending, { readonly _tag: string }>();
  const hears: Listener["hears"] = (said) => Deferred.done(answer, said);

  /** The last transaction that was signed, and is there with its bytes. */
  let signed: Hash.Hash | undefined;
  /** What was signed is there before it leaves. Something else is: it does not leave. */
  const onSigned = (now: Signed) => {
    const text = Kept.toJson({ _tag: "Sent", calls, sent: fromSigned(now), raw: now.raw });
    return Effect.flatMap(patiently(put(text)), (done) => {
      signed = now.hash;
      return done ? Effect.void : Effect.fail(new Overtaken());
    });
  };
  const write = (sent: Pending) =>
    sent._tag === "Transactions" && sent.hashes.some((hash) => hash === signed)
      ? Effect.void
      : later(key, put(Kept.toJson({ _tag: "Sent", calls, sent })));
  /** What was written goes when nothing was sent. Of what was not kept, nothing left. */
  const refused = (error: { readonly _tag: string }) =>
    // a wallet that answers late says of a revert what it says to `Tx.submit`, which explains it
    isUnsent(error) || error._tag === "TxOnceError" || error._tag === "EstimateReverted"
      ? later(
          key,
          Effect.flatMap(put(rest), (done) =>
            // another one sends the same bytes: that they were refused here says little
            done ? Effect.succeed(true) : Effect.as(saysLittle(error), true),
          ),
        )
      : Effect.void;
  const late = Deferred.await(answer).pipe(Effect.tap(write), Effect.tapError(refused));
  const timeout = yield* left;
  const submitted = submit(step, {
    ...options,
    id,
    ...(signsHere
      ? { onSigned, [wasChecked]: true }
      : { once: { keeps, hears }, [wasChecked]: true }),
    ...(timeout && { timeout }),
  }) as Effect.Effect<Pending, Failure<unknown> | TxOnceError | Overtaken, Needs>;
  const pending = yield* restore(submitted).pipe(
    Effect.provideService(Mark.Marking, (fees, limit) => Mark.write(Mark.of(key), fees, limit)),
    Effect.tap(write),
    Effect.tapError((error) => {
      if (error._tag !== "TxLost" || error.pending === undefined) return refused(error);
      // a handle here is what the signer was asked for, and not what it said that it sent
      return error.pending._tag === "Handle" ? name(error.pending) : write(error.pending);
    }),
    // a page that is left, or a component that is taken away, before the wallet was asked. After, its
    // person may still answer
    Effect.onError((cause) => {
      if (isAsked && gaveUp(cause)) {
        return Effect.asVoid(Effect.forkDetach(Effect.exit(late), { startImmediately: true }));
      }
      if (signsHere || isAsked || Cause.hasFails(cause)) return Effect.void;
      isCut = true;
      return free;
    }),
    told,
  );
  return { text: there.at(-1)!, pending };
});

/** What was sent under the key, or is now. */
const under = Effect.fnUntraced(function* (
  once: Service,
  options: Asked,
  input: Input,
): Effect.fn.Return<Sent, Refusal | Overtaken, Needs> {
  const signer = yield* Sender;
  // a signer that cannot say it says why once it is asked to sign
  const { signsHere } = signer;
  // Until the key is read, a payment may already be on its way.
  const here =
    signsHere &&
    sender(signer, options.from).pipe(
      Effect.flatMap((account) =>
        Effect.map(signsHere(account), (here) => (here ? account : undefined)),
      ),
      Effect.orElseSucceed(() => undefined),
    );
  const from =
    here &&
    (yield* limited(Effect.andThen(leaves("unnamed"), here), yield* options.left, (reached) =>
      Effect.fail(timedOut(reached)),
    ));
  return yield* Effect.uninterruptibleMask((restore) =>
    Effect.scoped(
      asking(
        once,
        from === undefined ? options : { ...options, from },
        input,
        from !== undefined,
        restore,
      ),
    ),
  );
});

/** The one that asks for a key. */
interface Asking {
  /** How it ended. Nothing when it gave up: whoever waits looks itself. */
  readonly answer: Deferred.Deferred<Exit.Exit<Sent, Refusal | Overtaken> | undefined>;
  /** Who it is, once it began: it may be stopped with the request of a server that it was in. */
  who?: Alive;
}

/** Whether it was cut, or its time was over: that is about itself, and not about the key. */
const gaveUp = (cause: Cause.Cause<Refusal | Overtaken>): boolean =>
  Cause.hasInterrupts(cause) ||
  cause.reasons.some(
    (reason) =>
      Cause.isFailReason(reason) &&
      (reason.error._tag === "SignerError" || reason.error._tag === "TxLost") &&
      reason.error.reason._tag === "TimedOut",
  );

/** The answers that are on their way, by service, and by the calls and their key. */
const going = new WeakMap<Service, Map<string, Asking>>();

/** The same for whoever asks for a key while another fiber does: one of them looks and signs. */
const alone = (
  once: Service,
  options: Asked,
  input: Input,
): Effect.Effect<Sent, Refusal | Overtaken, Needs> =>
  Effect.uninterruptibleMask((restore) =>
    Effect.suspend(() => {
      const all = going.get(once) ?? new Map<string, Asking>();
      going.set(once, all);
      const { contents, left } = options;
      const key = `${contents} ${options.key}`;
      const there = all.get(key);
      if (there !== undefined) {
        const { answer } = there;
        // what the one that was stopped wrote is under the key, as that of another program would be
        const gone = Effect.map(
          Effect.repeat(
            stopped(() => (there.who === undefined ? [] : [there.who])),
            { until: (isStopped) => isStopped },
          ),
          () => {
            if (all.get(key) === there) all.delete(key);
            return undefined;
          },
        );
        // the other one may have it signed after this one gave up
        const heard = Effect.andThen(
          leaves("unnamed"),
          Effect.raceFirst(Deferred.await(answer), gone),
        );
        return Effect.flatMap(left, (left) =>
          restore(limited(heard, left, (reached) => Effect.fail(timedOut(reached)))),
        ).pipe(Effect.flatMap((exit) => exit ?? restore(alone(once, options, input))));
      }
      const mine: Asking = { answer: Deferred.makeUnsafe() };
      all.set(key, mine);
      const asking = alive(under(once, options, input), (who) => {
        mine.who = who;
      });
      return Effect.onExit(restore(asking), (exit) => {
        if (all.get(key) === mine) all.delete(key);
        const isNoAnswer = Exit.isFailure(exit) && gaveUp(exit.cause);
        return Deferred.succeed(mine.answer, isNoAnswer ? undefined : exit);
      });
    }),
  );

/**
 * Sends the bytes that were kept, when the node has no such transaction: the program may have stopped
 * before they left. They can be mined once. What refuses them says less than the wait that follows.
 */
const again = (
  { pending, raw }: Sent,
  takes: Effect.Effect<boolean | undefined>,
): Effect.Effect<void, Overtaken, Transport.Transport> => {
  if (raw === undefined || pending._tag !== "Transactions") return Effect.void;
  const [hash] = pending.hashes;
  return Effect.gen(function* () {
    // of a node that does not say, the wait asks again
    const known = yield* Effect.result(knownOf(hash!));
    if (Result.isFailure(known) || known.success !== undefined) return;
    const isMine = yield* takes;
    if (isMine === false) return yield* new Overtaken();
    if (isMine) {
      yield* Effect.ignore(
        Broadcast.use(({ send }): Effect.Effect<unknown, unknown, Transport.Transport> =>
          send(raw),
        ),
      );
    }
  });
};

/**
 * Fails when what was mined is the payment of another key. A wait takes the transaction that took a
 * nonce and does the same for the same one, sped up. It is another payment when its fees have the mark
 * of another key: this one was signed at that nonce, and can never be mined.
 */
const ownOf = Effect.fnUntraced(function* (
  key: string,
  pending: Pending,
  receipts: ReadonlyArray<Receipt.Receipt>,
) {
  // a signer that signs here says the nonce. The fees of a wallet are its own
  if (pending._tag !== "Transactions" || pending.nonces === undefined) return;
  const other = receipts.find(({ transactionHash }) => !pending.hashes.includes(transactionHash));
  if (other === undefined) return;
  const replacedBy = other.transactionHash;
  const taker = yield* ask(getTransactionByHash(replacedBy));
  if (taker === null || !isOf(replacedBy, taker.hash)) {
    return yield* new TransportError({
      reason: { _tag: "MalformedResponse", body: null },
      message: `The node has a receipt of the transaction ${replacedBy}, and not the transaction: nothing says whether it is this payment`,
    });
  }
  const mark = "maxFeePerGas" in taker ? Mark.read(taker) : undefined;
  if (mark === undefined || mark === Mark.of(key)) return;
  // a success is proven by nobody, and this one is a failure here: the calls are signed again
  yield* placed(other);
  const reason = { _tag: "Replaced" } as const;
  const transaction = pending.hashes[0]!;
  return yield* new TxDropped({ reason, transaction, replacedBy, receipts: [] });
});

/**
 * Whether a failure of a wait leaves nothing that was made: the calls may be signed again. Of calls
 * that run as one, the transaction may be a success: a smart account or a Safe reverts inside it, that
 * of a wallet too, and an account that lost its code runs none of its batch.
 */
const isUndone = (error: Refusal | Overtaken, pending: Pending): boolean =>
  isOutcome(error) &&
  (error.receipts.every(({ status }) => status === "reverted") ||
    ((pending._tag === "Handle" || pending.atomic === true || pending.hashes.length === 1) &&
      error instanceof TxReverted &&
      error.receipts.length === 1));

/** Gives the receipts of what was sent under the key, or is now. */
const made = Effect.fnUntraced(function* (
  once: Service,
  asked: Asked,
  input: Input,
  onSent: SendOnceOptions<any>["onSent"],
): Effect.fn.Return<any, Refusal | Overtaken, any> {
  const calls = isCalls(input) ? input : [input];
  const { key, left, contents, ...options } = asked;
  const sent = yield* alone(once, asked, input);
  const { isAsked = false, mine, mined, pending } = sent;
  let { text } = sent;
  const { from, chainId } = pending;
  /** Whether what reverted can still run, as its signer said last. */
  let runs: Runs = "never";
  /**
   * Makes what is there of this run, before what it found is sent again. What it signed is already.
   * `undefined` of a store that does not say: nothing is sent again then.
   */
  const takes = Effect.gen(function* () {
    if (mine === undefined) return true;
    const done = yield* patiently(once.swap(key, text, mine));
    if (done) text = mine;
    return done;
  }).pipe(Effect.orElseSucceed(() => undefined));
  const waiting = onChain(chainId, `What was sent for "${key}"`, "wait for it").pipe(
    Effect.andThen(again(sent, takes)),
    Effect.andThen(
      onSent === undefined || isAsked ? Effect.void : Effect.suspend(() => onSent(pending)),
    ),
    // a smart account gives its operation to a bundler that has it not
    Effect.andThen(
      Effect.provideService(
        settled(pending, { calls }, options),
        Resends,
        Effect.map(takes, (done) => done === true),
      ),
    ),
    Effect.provideService(Runs, (id, now) => {
      if (pending._tag === "Handle" && id === pending.id) runs = now;
    }),
    Effect.tap((receipts) => ownOf(key, pending, receipts)),
    Effect.catchTag("TxLost", (lost) =>
      mined === undefined || lost.reason._tag !== "UnknownBatch"
        ? Effect.fail(lost)
        : // its signer knows nothing of it any more, and it gave receipts before: the node has them
          Effect.mapError(
            settled({ _tag: "Transactions", hashes: mined, from, chainId }, { calls }, options),
            () => lost,
          ),
    ),
  );
  const receipts: ReadonlyArray<Receipt.Receipt> = yield* limited(
    waiting,
    yield* left,
    ({ receipts }) => Effect.fail(timedOut({ left: pending, receipts })),
  ).pipe(
    Effect.mapError((error) => {
      if (
        error._tag === "RpcError" ||
        error._tag === "TransportError" ||
        error._tag === "SignerError"
      ) {
        return unanswered(pending, error);
      }
      return error instanceof TxReverted
        ? about(lone(error, calls.length === 1), calls[error.call ?? -1])
        : error;
    }),
    // another one may have freed it, and paid again: that is not touched
    Effect.tapError((error) => {
      if (!isUndone(error, pending)) return Effect.void;
      const reverted = Kept.toJson({ _tag: "Reverted", calls: contents, sent: pending });
      const now = runs === "never" ? undefined : reverted;
      return later(key, Effect.as(once.swap(key, text, now), true));
    }),
  );
  if (pending._tag === "Handle") {
    // the receipt of an operation is a part of one of its bundler: its signer alone tells which
    const hashes = pending.signed ? undefined : receipts.map((one) => one.transactionHash);
    const known = Kept.toJson({ _tag: "Sent", calls: contents, sent: pending, mined: hashes });
    if (known !== text) yield* later(key, Effect.as(once.swap(key, text, known), true));
  }
  return isCalls(input) ? receipts : receipts[0];
});

/**
 * Sends calls once under a key, through a double click, a reload or a crash. What was sent under the
 * key already is waited for, and nothing is signed. The key names the payment, an invoice for one,
 * and not the click: other calls under it are not sent, and fail with a `Tx.Unsupported` `OtherCalls`.
 *
 * The receipts are given as `Tx.send` gives them, each time. A key is free again when nothing was
 * sent, or when all of it reverted or was dropped. After a {@link TxLost} with a wallet, somebody
 * looks in it, then {@link forget} frees the key.
 *
 * What reverted from a Safe whose owner signed it can still be executed, by anybody. The next call asks the
 * Safe first: it gives that payment, or sends the same transaction of the Safe again. Only one can run.
 *
 * With a key of the program, what is signed is kept before it leaves: a program that stopped, wherever
 * it did, finds its payment, and sends the same bytes again when the node has them not. So it is with the
 * operation of a smart account, when its bundler has it not.
 *
 * Two payments alike stay two: with no fees given, a signer of this library ends both fees with digits
 * that come from the key. One that lost its nonce to the other fails with a `Tx.Dropped`.
 *
 * `onSent` has what was sent before the wait, to show its hash. It fails nothing, and costs no payment.
 *
 * Several calls are one transaction, or are not sent: `Tx.Unsupported` `Atomic` with a signer that does
 * not run them as one. Give each a key of its own then. A `timeout` is one limit for all of it, and a
 * second call under the key waits for what the first one sent.
 *
 * ```text
 * service   Tx.Once, Sender (a signer), Transport
 * Tx.Once   claim(key). Nothing there: swap with what the signer gave, before the wait
 * RPC       what Tx.submit asks, when nothing is under the key. When its bytes are,
 *           eth_getTransactionByHash. Then what Tx.wait asks
 * ```
 */
export const sendOnce: <
  const I extends Sendable | ReadonlyArray<Sendable>,
  // what `onSent` needs
  Needs = never,
>(
  calls: I,
  options: SendOnceOptions<Needs>,
) => Effect.Effect<
  Effect.Success<ReturnType<typeof send<I>>>,
  Effect.Error<ReturnType<typeof send<I>>> | TransportUnknownChain | TxOnceError,
  // not inferred from what a caller expects, as `Effect.all` does: it would be `any`
  Once | Sender | Transport.Transport | NoInfer<Needs>
> = Effect.fnUntraced(function* (
  input: Input,
  given: SendOnceOptions<any>,
): Effect.fn.Return<any, Refusal | TransportUnknownChain, Once | Needs> {
  const calls = isCalls(input) ? input : [input];
  if (calls.length === 0) return [];
  const once = yield* Once;
  const { timeout, onSent, ...options } = merge<SendOnceOptions<any>>(yield* Options, given);
  // an option that is none says nothing of what was sent under the key before
  yield* besideSend(checkedDepth(options.confirmations));
  const left = yield* besideSend(leftOf(timeout));
  const contents = yield* Kept.contentsOf(calls);
  return yield* Effect.retry(made(once, { ...options, left, contents }, input, onSent), {
    while: (error) => error._tag === "Overtaken",
  });
}) as never;

/**
 * Frees a key of {@link sendOnce} under which nobody knows whether anything was sent: a wallet was
 * asked, and its answer was not kept. It is for a person who looked in their wallet and did not find the
 * payment. The next `Tx.sendOnce` then signs.
 *
 * It waits for a wallet that is being asked now, in this tab or another one, and leaves what that one
 * sends: `Tx.Once.page` and `Tx.Once.stored` can. Over `Tx.Once.make` nobody waits. What was sent is not
 * forgotten: it may still be mined, and `Tx.cancel` takes its place. Nor is what reverted from a Safe and
 * can still run: the next call asks the Safe, and needs nobody.
 *
 * ```text
 * service   Tx.Once
 * ```
 */
export const forget: (key: string) => Effect.Effect<void, TxOnceError, Once> = Effect.fnUntraced(
  function* (key) {
    const once = yield* Once;
    const id = Hex.fromBytes(yield* randomBytes(32)) as Hash.Hash;
    // nothing leaves under it: whoever finds it may sign
    const mark = Kept.toJson({ _tag: "Unsigned", id, calls: id });
    const there = yield* once.claim(key, mark);
    const kept = there === undefined ? undefined : Option.getOrUndefined(Kept.fromJson(there));
    if (there === undefined || kept?._tag === "Unsigned" || kept?._tag === "Asked") {
      yield* once.swap(key, there ?? mark, undefined);
    }
  },
  Effect.scoped,
);
