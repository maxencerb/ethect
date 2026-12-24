/**
 * What apps ask, from its arrival to its answer.
 *
 * ```text
 * it comes      expired             8000
 *               not of the session  4100: the method, the chain or the account
 *               not readable        -32602
 *               a second batch of one id   5720, and more than 20 that wait   -32005
 *               any other           written down, then one of `requests`
 * it comes again                    nothing: it is there, or it was answered
 *
 * answerWith    "begun"             written before the work starts
 *               the work            done once, whoever else answers
 *               "done"              written with the answer, until the relay has the answer
 *
 * the next start
 *               waiting             one of `requests` again
 *               begun               not done again: the app is told that it may have been
 *               done                an answer the relay does not have yet is sent
 * ```
 *
 * The record of a request stays until its time is over, though it was answered: a relay may give a
 * message again, and what was paid once must not be asked for twice. What only reads the wallet is
 * not written down.
 *
 * Two tabs of a wallet both show a request. A lock keeps one out while the other does the work, and
 * the store says to the second one that it is done.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import {
  Cause,
  Clock,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Latch,
  Option,
  Result,
  Schema,
  type Scope,
  type Stream,
} from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import type { Channel } from "../protocol/channel.ts";
import * as Messages from "../protocol/messages.ts";
import * as Namespaces from "../protocol/namespaces.ts";
import * as Read from "../protocol/read.ts";
import type * as Sessions from "../protocol/sessions.ts";
import * as Store from "../protocol/store.ts";
import { alone } from "../relay/locks.ts";
import { pauses } from "../relay/pauses.ts";
import * as Asks from "./asks.ts";
import { codes } from "./codes.ts";
import { methods, reads } from "./methods.ts";
import type { Ask, Request, Session, Wallet } from "./service.ts";
import * as Waiting from "./waiting.ts";

type Kept = Sessions.Session<Sessions.Kept>;
type Outcome = Result.Result<unknown, Messages.Refusal>;

/** What is kept of a request. */
const Written = Schema.Struct({
  topic: Schema.String,
  id: Schema.Union([Schema.Number, Schema.String]),
  chainId: Schema.Int,
  method: Schema.String,
  /** Nothing once it is answered. */
  params: Schema.Unknown,
  /** Seconds since 1970. */
  expiry: Schema.Int,
  /** Milliseconds since 1970: the first to come is the first of `requests`. */
  since: Schema.Int,
  state: Schema.Literals(["waiting", "begun", "done"]),
  /** The answer as it is sent, until the relay has it. */
  answer: Schema.optionalKey(Schema.String),
});
type Written = typeof Written.Type;

/** A request that waits for its answer in this program. */
interface Live {
  readonly name: string;
  readonly session: Kept;
  readonly record: Written;
  readonly request: Request;
  readonly over: Deferred.Deferred<void>;
  /** Whether somebody here is at it. */
  taken: boolean;
}

/** How many requests of a session may wait: a person looks at one at a time. */
const MOST = 20;
/** How long a request that names no time is good for, in seconds. No request is for longer than a week. */
const UNTIMED = 24 * 60 * 60;
const LONGEST = 7 * UNTIMED;
/** How long after its time an answer is still sent, in seconds: it may say what was paid. */
const LATE = 60;

const refusal = (code: number, message: string) => new Messages.Refusal({ code, message });
const internal = (message: string) => refusal(codes.internal, message);

const refused = refusal(codes.rejected, "The user refused the request");

/** What an app is told of a request whose work did not come to its end. */
const interrupted = internal(
  "The wallet stopped while it answered this request. It may have signed and sent it: look in the wallet before you ask again",
);

/** The name of a request in the store. An id is a number, or any text the app likes. */
const nameOf = (topic: string, id: Messages.Id): string =>
  `${topic}/${typeof id === "number" ? id : bytesToHex(sha256(utf8ToBytes(id))).slice(0, 32)}`;

/**
 * When a request is over, in seconds. One that names no time counts from its id, which holds the
 * milliseconds it was made at: counted from now, a relay that gives an old one again would have the
 * person asked twice.
 */
const expiryOf = (request: { readonly [key: string]: unknown }, id: Messages.Id, now: number) => {
  const named = Read.count(request["expiryTimestamp"]) ?? Read.count(request["expiry"]);
  const made = typeof id === "number" ? Math.floor(id / 1_000_000) : 0;
  const isTime = made > now - 52 * LONGEST && made <= now;
  return Math.min(named ?? (isTime ? made : now) + UNTIMED, now + LONGEST);
};

/** Why a session does not allow a request, if it does not. */
const outside = (
  grants: ReadonlyArray<Namespaces.Grant>,
  chainId: number | undefined,
  method: string,
): Messages.Refusal | undefined => {
  if (chainId === undefined || !Namespaces.chainsOf(grants).includes(chainId)) {
    return refusal(
      codes.unauthorized,
      `This session has no account on chain ${chainId ?? "of this name"}: connect again with this chain`,
    );
  }
  if (Namespaces.allows(grants, chainId, method)) return undefined;
  return methods.includes(method)
    ? refusal(codes.unauthorized, `This session does not allow ${method} on chain ${chainId}`)
    : refusal(codes.unsupported, `This wallet does not answer ${method}`);
};

export interface Requests {
  readonly all: Stream.Stream<Request>;
  /** A `wc_sessionRequest` that came. */
  readonly receive: (session: Kept, request: Messages.Request) => Effect.Effect<void>;
  /** An answer another tab gave. */
  readonly answered: (session: Kept, id: Messages.Id) => Effect.Effect<void>;
  /** The session is over: nobody waits for an answer. */
  readonly ended: (topic: string) => Effect.Effect<void>;
}

export const make = ({
  batches,
  channel,
  seen,
  sessions,
  store,
}: {
  readonly batches: Wallet["Service"]["batches"];
  readonly channel: Channel;
  readonly sessions: Sessions.Sessions<Sessions.Kept>;
  readonly store: KeyValueStore;
  /** A session as the wallet sees it. */
  readonly seen: (session: Kept) => Session;
}): Effect.Effect<Requests, never, Scope.Scope> =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const records = Store.collection(store, "walletconnect/wallet/request/", Written);
    const waiting = yield* Waiting.make<Request>();
    const lives = new Map<string, Live>();
    /** Open once what an earlier program left is read: until then nothing new is. */
    const ready = Latch.makeUnsafe(false);

    const seconds = Effect.map(Clock.currentTimeMillis, (now) => Math.floor(now / 1000));
    const lockOf = (name: string) => `walletconnect/wallet/request/${name}`;
    const isKept = ({ method }: Written) => !reads.has(method);

    /** Something that went wrong where nobody can be told: it is logged. */
    const noted = <E extends { readonly message: string }>(work: Effect.Effect<void, E>) =>
      Effect.catch(work, (error) => Effect.logWarning(error.message, error));

    /** Nobody is to answer it any more. */
    const close = Effect.fnUntraced(function* (live: Live) {
      if (lives.get(live.name) === live) lives.delete(live.name);
      yield* waiting.remove(live.request);
      yield* Deferred.succeed(live.over, undefined);
    });

    // --- what came of it, on its way to the app -------------------------------------------------

    /** Has the relay take an answer. It is tried again for as long as the app may wait for it. */
    const send = Effect.fnUntraced(function* (session: Kept, record: Written, outcome: Outcome) {
      const request = { ...record, _tag: "Request", method: "wc_sessionRequest" } as const;
      const left = Math.max(LATE, record.expiry - (yield* seconds));
      yield* channel.answer(session, request, outcome).pipe(
        Effect.retry({
          while: (error) => error._tag === "RelayError" && error.reason === "Unreachable",
          schedule: pauses,
        }),
        Effect.timeoutOption(left * 1000),
        Effect.catchIf(
          (error) => error._tag === "RelayError" && error.reason === "TooLong",
          () => {
            const why = `The wallet did what ${record.method} asks, and its answer is too long for the relay`;
            return channel.answer(session, request, Result.fail(internal(why)));
          },
        ),
      );
    });

    /**
     * Sends the answer of a request that is done, and forgets it once the relay has it. Whoever waits
     * for this does so for 5 seconds: it goes on without them, and at the next start.
     */
    const deliver = Effect.fnUntraced(function* (session: Kept, name: string, record: Written) {
      const { answer, ...sent } = record;
      const message = answer === undefined ? undefined : Messages.read(answer);
      if (message?._tag !== "Answer") return;
      const sending = send(session, record, message.outcome).pipe(
        Effect.andThen(isKept(record) ? records.set(name, sent) : Effect.void),
        noted,
      );
      yield* Effect.timeoutOption(Fiber.await(yield* Effect.forkIn(sending, scope)), "5 seconds");
    });

    /** Writes down that a request is done, with its answer. */
    const done = Effect.fnUntraced(function* (name: string, record: Written, outcome: Outcome) {
      const { id, method } = record;
      const unwritable = `The wallet did what ${method} asks, and its result holds what JSON cannot write`;
      const answer =
        Messages.answer(id, outcome) ?? Messages.answer(id, Result.fail(internal(unwritable)))!;
      const after: Written = { ...record, params: null, state: "done", answer };
      if (isKept(record)) yield* noted(records.set(name, after));
      return after;
    });

    // --- an answer ------------------------------------------------------------------------------

    /**
     * Whether a request may still be done: `undefined`, or the refusal to give, or `"over"` when
     * nobody waits for it. The person may have taken minutes to say yes.
     */
    const stopped = Effect.fnUntraced(function* ({ name, record, request, session }: Live) {
      if (record.expiry <= (yield* seconds)) return "over";
      // answered in another tab, or gone with its session
      if (isKept(record) && (yield* records.get(name))?.state !== "waiting") return "over";
      // what this tab knows of the session, and what another one may have changed
      const here = yield* Effect.option(sessions.current(session));
      const there = yield* sessions.stored(session);
      if (here._tag === "None" || there === undefined) return "over";
      for (const { grants } of [here.value, there]) {
        const why = outside(grants, record.chainId, record.method);
        if (why !== undefined) return why;
        const { ask } = request;
        const accounts = Namespaces.accountsOn(grants, record.chainId);
        if ("from" in ask && !accounts.includes(ask.from)) {
          return refusal(codes.unauthorized, `This session no longer has the account ${ask.from}`);
        }
      }
      return undefined;
    });

    /** What came of the work. One that ended with no word of its own may have been done. */
    const outcomeOf = (exit: Exit.Exit<unknown, Messages.Refusal>): Outcome =>
      Exit.match(exit, {
        onSuccess: (result) => Result.succeed(result),
        onFailure: (cause) =>
          Result.fail(Option.getOrElse(Cause.findErrorOption(cause), () => interrupted)),
      });

    /**
     * The work of a request, under its lock, until its answer is written down: nothing when nobody
     * waits for it any more. `fault` is what stopped the work, when it was no refusal.
     */
    const perform = <R>(
      live: Live,
      work: Effect.Effect<unknown, Messages.Refusal, R>,
      restore: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>,
    ): Effect.Effect<
      { readonly record: Written; readonly fault?: Cause.Cause<never> } | undefined,
      never,
      R
    > =>
      Effect.gen(function* () {
        const { name, record } = live;
        const why = yield* stopped(live);
        if (why === "over") return undefined;
        if (why !== undefined) return { record: yield* done(name, record, Result.fail(why)) };
        if (isKept(record)) yield* records.set(name, { ...record, state: "begun" });
        const exit = yield* Effect.exit(restore(work));
        const after = yield* done(name, record, outcomeOf(exit));
        return Exit.isFailure(exit) && !Cause.hasFails(exit.cause)
          ? { record: after, fault: exit.cause as Cause.Cause<never> }
          : { record: after };
      }).pipe(
        // Only what comes before the work fails so.
        Effect.catch((error) =>
          Effect.gen(function* () {
            yield* Effect.logWarning(error.message, error);
            const why = internal("The wallet could not write down this request, and did nothing");
            return { record: yield* done(live.name, live.record, Result.fail(why)) };
          }),
        ),
      );

    const answerWith =
      (live: Live): Request["answerWith"] =>
      (work) =>
        Effect.suspend(() => {
          if (live.taken || Deferred.isDoneUnsafe(live.over)) return Effect.void;
          live.taken = true;
          return Effect.uninterruptibleMask((restore) =>
            Effect.gen(function* () {
              const ended = yield* Effect.scoped(
                // another tab may be at it, for as long as its person takes
                Effect.andThen(restore(alone(lockOf(live.name))), perform(live, work, restore)),
              );
              yield* close(live);
              if (ended === undefined) return;
              yield* deliver(live.session, live.name, ended.record);
              // The app was told: a fault of the wallet is still the wallet's to see.
              if (ended.fault !== undefined) return yield* Effect.failCause(ended.fault);
            }),
          ).pipe(
            // given up before it was begun: it still waits
            Effect.onInterrupt(() => Effect.sync(() => void (live.taken = false))),
          );
        });

    // --- a request ------------------------------------------------------------------------------

    /**
     * Forgets a request once its time is over: until then it is known, should the relay give it
     * again. Nobody waits for one that is not answered by then.
     */
    const expiring = (session: Kept, name: string, record: Written, live?: Live) =>
      Effect.gen(function* () {
        yield* Effect.sleep(Math.max(0, record.expiry * 1000 - (yield* Clock.currentTimeMillis)));
        // one that somebody is at is answered, though late
        if (live !== undefined && !live.taken) yield* close(live);
        yield* Effect.sleep(LATE * 1000);
        if (isKept(record)) yield* noted(records.remove(name));
      }).pipe(Effect.forkIn(session.scope));

    /** Has a request wait for its answer. */
    const open = Effect.fnUntraced(function* (
      session: Kept,
      name: string,
      record: Written,
      ask: Ask,
    ) {
      const over = Deferred.makeUnsafe<void>();
      const request: Request = {
        session: seen(session),
        chainId: record.chainId,
        method: record.method,
        params: record.params,
        ask,
        expiresAt: DateTime.makeUnsafe(record.expiry * 1000),
        answerWith: (work) => answerWith(live)(work),
        reject: Effect.suspend(() => answerWith(live)(refused)),
        over: Deferred.await(over),
      };
      const live: Live = { name, session, record, request, over, taken: false };
      lives.set(name, live);
      yield* waiting.add(request);
      yield* expiring(session, name, record, live);
    });

    /** Reads what an app asks, for a session that allows it. */
    const reading = (
      grants: ReadonlyArray<Namespaces.Grant>,
      chainId: number | undefined,
      method: string,
      params: unknown,
    ): Result.Result<{ readonly ask: Ask; readonly chainId: number }, Messages.Refusal> => {
      const why = outside(grants, chainId, method);
      if (chainId === undefined || why !== undefined) return Result.fail(why!);
      const accounts = Namespaces.accountsOn(grants, chainId);
      return Result.map(Asks.read(method, params, { chainId, accounts }), (ask) => ({
        ask,
        chainId,
      }));
    };

    /** Why one more request of a session cannot wait beside the others. */
    const crowded = (session: Kept, ask: Ask): Messages.Refusal | undefined => {
      const others = [...lives.values()].filter((live) => live.session === session);
      if (others.length >= MOST) {
        return refusal(codes.tooMany, `${MOST} requests of this app wait already`);
      }
      const id = ask._tag === "Calls" ? ask.id : undefined;
      const isSame = ({ request: { ask } }: Live) => ask._tag === "Calls" && ask.id === id;
      return id !== undefined && others.some(isSame)
        ? refusal(codes.duplicateId, "A batch of this id waits for its answer already")
        : undefined;
    };

    /**
     * Writes down a request, unless another tab did, and says whether it still waits: the other tab
     * may be at it already.
     */
    const isWaiting = (name: string, record: Written) =>
      Effect.gen(function* () {
        yield* alone(lockOf(name));
        const there = yield* records.get(name);
        if (there === undefined) yield* records.set(name, record);
        return (there ?? record).state === "waiting";
      }).pipe(Effect.scoped);

    const receive = Effect.fnUntraced(function* (session: Kept, message: Messages.Request) {
      yield* ready.await;
      const { id } = message;
      if (typeof id === "number" && !Number.isSafeInteger(id)) {
        return yield* Effect.logWarning(
          "A request was left out: its id has more digits than a JSON number keeps, and no answer would find it",
        );
      }
      const name = nameOf(session.topic, id);
      if (lives.has(name)) return;
      const kept = yield* records.get(name);
      if (kept !== undefined && kept.state !== "waiting") return;
      const state = yield* Effect.option(sessions.current(session));
      if (state._tag === "None") return;

      const { chainId: chain, request } = Read.fields(message.params);
      const fields = Read.fields(request);
      const { params = null } = fields;
      const method = Read.text(fields["method"]);
      const since = yield* Clock.currentTimeMillis;
      const now = Math.floor(since / 1000);
      const expiry = expiryOf(fields, id, now);
      const read =
        expiry <= now
          ? Result.fail(refusal(codes.expired, "Session request expired"))
          : reading(state.value.grants, Namespaces.chainOf(chain), method, params);
      const why = Result.isFailure(read) ? read.failure : crowded(session, read.success.ask);
      if (Result.isFailure(read) || why !== undefined) {
        return yield* sessions.reply(session, message, Result.fail(why!));
      }
      const { ask } = read.success;
      const { topic } = session;
      // An app may ask of a batch from another chain than the one it was sent on.
      const batch =
        method === "wallet_getCallsStatus"
          ? yield* batches.get(seen(session), Read.text(Read.items(params)[0]))
          : undefined;
      const chainId = batch?.pending.chainId ?? read.success.chainId;
      const record: Written = {
        topic,
        id,
        chainId,
        method,
        params,
        expiry,
        since,
        state: "waiting",
      };
      if (!isKept(record) || (yield* isWaiting(name, record))) {
        yield* open(session, name, record, ask);
      }
    });

    // --- the next start -------------------------------------------------------------------------

    /** Tells the app what came of a request that an earlier program began. */
    const resume = Effect.fnUntraced(function* (session: Kept, name: string) {
      const record = yield* Effect.scoped(
        Effect.gen(function* () {
          // the tab that is at it has the lock for as long as it is there
          yield* alone(lockOf(name));
          const record = yield* records.get(name);
          return record?.state === "begun"
            ? yield* done(name, record, Result.fail(interrupted))
            : record;
        }),
      );
      if (record?.state === "done") yield* deliver(session, name, record);
    });

    const restore = Effect.gen(function* () {
      const byTopic = new Map((yield* sessions.all).map((session) => [session.topic, session]));
      const now = yield* seconds;
      const left: Array<{ readonly name: string; readonly record: Written }> = [];
      for (const name of yield* records.names) {
        const record = yield* records.get(name);
        if (record === undefined) continue;
        if (!byTopic.has(record.topic) || record.expiry + LATE <= now) yield* records.remove(name);
        else left.push({ name, record });
      }
      left.sort((one, other) => one.record.since - other.record.since);
      for (const { name, record } of left) {
        const session = byTopic.get(record.topic)!;
        if (record.state !== "waiting") {
          yield* expiring(session, name, record);
          yield* Effect.forkIn(noted(resume(session, name)), session.scope);
          continue;
        }
        const state = yield* Effect.option(sessions.current(session));
        if (state._tag === "None" || record.expiry <= now) continue;
        const read = reading(state.value.grants, record.chainId, record.method, record.params);
        if (Result.isSuccess(read)) yield* open(session, name, record, read.success.ask);
      }
    });

    yield* restore.pipe(noted, Effect.ensuring(ready.open), Effect.forkScoped);

    return {
      all: waiting.all,
      receive: (session, message) => {
        const refused = (error: unknown, why: Messages.Refusal) =>
          Effect.andThen(
            Effect.logWarning(why.message, error),
            sessions.reply(session, message, Result.fail(why)),
          );
        return receive(session, message).pipe(
          // It cannot be kept: shown, it might be answered twice.
          Effect.catch((error) =>
            refused(
              error,
              internal("The wallet could not write down this request, and did nothing"),
            ),
          ),
          // Something that breaks what reads it, such as a list in a list ten thousand times: what this
          // app asks next is still heard.
          Effect.catchDefect((defect) =>
            refused(defect, refusal(codes.invalidParams, "The wallet cannot read this request")),
          ),
        );
      },
      answered: (session, id) =>
        Effect.suspend(() => {
          const live = lives.get(nameOf(session.topic, id));
          if (live === undefined || live.taken || !isKept(live.record)) return Effect.void;
          return records.get(live.name).pipe(
            Effect.flatMap((record) => (record?.state === "waiting" ? Effect.void : close(live))),
            noted,
          );
        }),
      ended: Effect.fnUntraced(function* (topic) {
        for (const live of lives.values()) {
          if (live.session.topic === topic && !live.taken) yield* close(live);
        }
        const names = (yield* Effect.orElseSucceed(records.names, () => [])).filter((name) =>
          name.startsWith(`${topic}/`),
        );
        yield* Effect.forEach(names, (name) => noted(records.remove(name)), { discard: true });
      }),
    };
  });
