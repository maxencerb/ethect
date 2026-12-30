/**
 * What apps ask, from its arrival to its answer.
 *
 * ```text
 * it comes      expired             8000
 *               not of the session  4100: the method, the chain or the account
 *               not readable        -32602
 *               a second batch of one id   5720
 *               more than 20 that wait, or 400 kB of them   -32005
 *               any other           written down, then one of `requests`
 * it comes again                    nothing: it is there, or it was answered
 *
 * answerWith    "begun"             written before the work starts
 *               the work            done once, whoever else answers
 *               "done"              written with the answer, until the relay has the answer
 *
 * reject        4001, whether or not the store takes it
 *
 * either        the store does not say whether another tab did it   "look in the wallet", and what is
 *               kept of it stays
 *
 * the next start
 *               waiting             one of `requests` again, or refused when the session changed
 *               begun               not done again: the app is told that it may have been
 *               done                an answer the relay does not have yet is sent
 * ```
 *
 * What is kept of a request is in `records.ts`. What only reads the wallet is not written down.
 *
 * A store that takes no more is no reason to do a thing twice. What cannot be written down is not
 * begun, and is forgotten: asked again at the next start, it would be done after its app was told
 * that nothing was. That nothing was done is only said once the store said so, under the lock of
 * the request: another tab may have paid, and be closed.
 *
 * Two tabs of a wallet both show a request. A lock keeps one out while the other does the work, and
 * the store says to the second one that it is done. It waits for that until the request is over. A
 * page that may have no locks asks the store alone.
 */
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
  type Scope,
  type Stream,
} from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import type { Channel } from "../protocol/channel.ts";
import * as Messages from "../protocol/messages.ts";
import * as Namespaces from "../protocol/namespaces.ts";
import { noted } from "../protocol/noted.ts";
import * as Read from "../protocol/read.ts";
import { seconds } from "../protocol/seconds.ts";
import type * as Sessions from "../protocol/sessions.ts";
import * as Store from "../protocol/store.ts";
import { alone } from "../relay/locks.ts";
import { pauses } from "../relay/pauses.ts";
import * as Asks from "./asks.ts";
import { codes, internal, refusal } from "./codes.ts";
import { methods, reads } from "./methods.ts";
import { expiryOf, LATE, nameOf, withAnswer, Written } from "./records.ts";
import type { Ask, Request, Session, Wallet } from "./service.ts";
import * as Waiting from "./waiting.ts";

type Kept = Sessions.Session<Sessions.Kept>;
type Outcome = Result.Result<unknown, Messages.Refusal>;

/** A request that waits for its answer in this program. */
interface Live {
  readonly name: string;
  readonly session: Kept;
  readonly record: Written;
  readonly request: Request;
  readonly over: Deferred.Deferred<void>;
  /** How long its text is. */
  readonly size: number;
  /** Whether somebody here answers it, or waits for another tab that does. */
  taken: boolean;
  /** Whether it is answered here, under its lock: that goes on to its end, whatever closes. */
  begun: boolean;
}

/** How many requests of a session may wait: a person looks at one at a time. */
const MOST = 20;
/**
 * How much of a session may wait, in characters: the store of a page has 5 MB, for all of its apps.
 * The code of the largest contract is 256,000 of them.
 */
const ROOM = 400_000;

const refused = refusal(codes.rejected, "The user refused the request");

/** What an app is told of a request whose work did not come to its end. */
const interrupted = internal(
  "The wallet stopped while it answered this request. It may have signed and sent it: look in the wallet before you ask again",
);

/**
 * What it is told when the store does not say what became of a request: another tab may have done
 * it.
 */
const unread = internal(
  "The wallet could not read what it kept of this request. Look in the wallet before you ask again",
);

/** An answer to give, and what stopped the work when it was no refusal. */
interface Ended {
  readonly record: Written;
  readonly fault?: Cause.Cause<never>;
  /** Whether what is kept of the request is not this, and stays. */
  readonly isUnread?: boolean;
}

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
    : refusal(codes.unsupported, `This wallet does not answer ${Read.short(method)}`);
};

/** How long a request is as text. */
const sizeOf = (params: unknown): number => JSON.stringify(params ?? null).length;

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

    const { lockOf } = records;
    const isKept = ({ method }: Written) => !reads.has(method);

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
          while: (error) => error._tag === "RelayError" && error.reason._tag === "Unreachable",
          schedule: pauses,
        }),
        Effect.timeoutOption(left * 1000),
        Effect.catchIf(
          (error) => error._tag === "RelayError" && error.reason._tag === "TooLong",
          () => {
            const why = `The wallet did what ${record.method} asks, and its answer is too long for the relay`;
            return channel.answer(session, request, Result.fail(internal(why)));
          },
        ),
      );
    });

    /**
     * Sends the answer of a request that is done, and forgets it once the relay has it. Whoever
     * waits for this does so for 5 seconds: it goes on without them, and at the next start.
     */
    const deliver = Effect.fnUntraced(function* (
      session: Kept,
      name: string,
      { isUnread = false, record }: Ended,
    ) {
      const { answer, ...sent } = record;
      const message = answer === undefined ? undefined : Messages.read(answer);
      if (message?._tag !== "Answer") return;
      const sending = send(session, record, message.outcome).pipe(
        Effect.andThen(isKept(record) && !isUnread ? records.set(name, sent) : Effect.void),
        noted,
      );
      yield* Effect.timeoutOption(Fiber.await(yield* Effect.forkIn(sending, scope)), "5 seconds");
    });

    /**
     * Writes down what came of a request that was begun. If it cannot, its record still says that
     * it was.
     */
    const done = Effect.fnUntraced(function* (name: string, begun: Written, outcome: Outcome) {
      const record = withAnswer(begun, outcome);
      if (isKept(record)) yield* noted(records.set(name, record));
      return record;
    });

    /**
     * Writes down the answer to a request of which nothing was done. A store that does not take it
     * is to forget the request, or it would be asked again. `false` when it does not do that
     * either.
     */
    const settled = (name: string, record: Written): Effect.Effect<boolean> =>
      isKept(record)
        ? records.set(name, record).pipe(
            Effect.catch((error) =>
              Effect.andThen(Effect.logWarning(error.message, error), records.remove(name)),
            ),
            Effect.as(true),
            Effect.catch((error) => Effect.as(Effect.logWarning(error.message, error), false)),
          )
        : Effect.succeed(true);

    /** The answer to a request the store could not take, of which nothing was done. */
    const unwritten = Effect.fnUntraced(function* (name: string, record: Written) {
      const nothing = withAnswer(
        record,
        Result.fail(internal("The wallet could not write down this request, and did nothing")),
      );
      if (yield* settled(name, nothing)) return nothing;
      const again =
        "The wallet could not write down this request, and has not done it. It may ask its user again when it next starts";
      return withAnswer(record, Result.fail(internal(again)));
    });

    // --- an answer ------------------------------------------------------------------------------

    /**
     * Whether a request still waits, read under its lock. The person may have taken minutes to say
     * yes.
     */
    const isLeft = Effect.fnUntraced(function* ({ name, record }: Live) {
      if (record.expiry <= (yield* seconds)) return false;
      // answered in another tab, or gone with its session
      return !isKept(record) || (yield* records.get(name))?.state === "waiting";
    });

    /**
     * Whether a request that waits may be done: `undefined`, or the refusal to give, or `"over"`
     * when its session is.
     */
    const stopped = Effect.fnUntraced(function* ({ record, request, session }: Live) {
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

    /** The answer to a request that is refused before anything was done. */
    const refusing = Effect.fnUntraced(function* (
      { name, record }: Pick<Live, "name" | "record">,
      why: Messages.Refusal,
    ) {
      const after = withAnswer(record, Result.fail(why));
      yield* settled(name, after);
      return after;
    });

    /**
     * Tells the app what came of a request that a program which is gone began, or `why` one that
     * waits cannot be answered any more.
     */
    const resume = Effect.fnUntraced(function* (
      session: Kept,
      name: string,
      why?: Messages.Refusal,
    ) {
      const record = yield* Effect.scoped(
        Effect.gen(function* () {
          // the tab that is at it has the lock for as long as it is there
          yield* alone(lockOf(name));
          const record = yield* records.get(name);
          if (record?.state === "begun") {
            return yield* done(name, record, Result.fail(interrupted));
          }
          return record?.state === "waiting" && why !== undefined
            ? yield* refusing({ name, record }, why)
            : record;
        }),
      );
      if (record?.state === "done") yield* deliver(session, name, { record });
    });

    /** The same, beside what goes on: another tab may be at it for as long as its person takes. */
    const resuming = (session: Kept, name: string, why?: Messages.Refusal) =>
      Effect.forkIn(noted(resume(session, name, why)), session.scope);

    /** What came of the work. One that ended with no word of its own may have been done. */
    const outcomeOf = (exit: Exit.Exit<unknown, Messages.Refusal>): Outcome =>
      Exit.match(exit, {
        onSuccess: (result) => Result.succeed(result),
        onFailure: (cause) =>
          Result.fail(Option.getOrElse(Cause.findErrorOption(cause), () => interrupted)),
      });

    /**
     * The work of a request that waits, under its lock, until its answer is written down: nothing
     * when its session is over.
     */
    const perform = <R>(
      live: Live,
      work: Effect.Effect<unknown, Messages.Refusal, R>,
      restore: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>,
    ): Effect.Effect<Ended | undefined, never, R> =>
      Effect.gen(function* () {
        const { name, record } = live;
        const why = yield* stopped(live);
        if (why === "over") return undefined;
        if (why !== undefined) return { record: yield* refusing(live, why) };
        const begun: Written = { ...record, state: "begun" };
        if (isKept(record)) yield* records.set(name, begun);
        const exit = yield* Effect.exit(restore(work));
        const after = yield* done(name, begun, outcomeOf(exit));
        return Exit.isFailure(exit) && !Cause.hasFails(exit.cause)
          ? { record: after, fault: exit.cause as Cause.Cause<never> }
          : { record: after };
      }).pipe(
        // Only what comes before the work fails so.
        Effect.catch((error) =>
          Effect.andThen(
            Effect.logWarning(error.message, error),
            Effect.map(unwritten(live.name, live.record), (record) => ({ record })),
          ),
        ),
      );

    /** The no of the person, which is told whether or not the store takes it. */
    const saidNo = (live: Live): Effect.Effect<Ended | undefined> =>
      Effect.gen(function* () {
        const why = yield* Effect.orElseSucceed(stopped(live), () => undefined);
        return why === "over" ? undefined : { record: yield* refusing(live, refused) };
      });

    /**
     * Answers a request once, whoever else is at it, and says whether it did. `answering` runs
     * under the lock of a request that waits.
     */
    const once = <R>(
      live: Live,
      answering: (
        restore: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>,
      ) => Effect.Effect<Ended | undefined, never, R>,
    ): Effect.Effect<boolean, never, R> =>
      Effect.suspend(() => {
        if (live.taken || Deferred.isDoneUnsafe(live.over)) return Effect.succeed(false);
        live.taken = true;
        return Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            const ended = yield* Effect.gen(function* () {
              // another tab may be at it, for longer than anybody waits for the answer
              const over = Effect.as(Deferred.await(live.over), false);
              const isAlone = yield* restore(Effect.raceFirst(alone(lockOf(live.name)), over));
              if (Deferred.isDoneUnsafe(live.over)) return undefined;
              live.begun = true;
              const left = yield* Effect.result(isLeft(live));
              if (Result.isSuccess(left)) {
                if (left.success) return yield* answering(restore);
                // The tab that was at it may have been closed before it told the app. Without a lock
                // nobody knows: it may be at it still.
                if (isAlone) yield* resuming(live.session, live.name);
                return undefined;
              }
              yield* Effect.logWarning(left.failure.message, left.failure);
              return { record: withAnswer(live.record, Result.fail(unread)), isUnread: true };
            }).pipe(Effect.scoped);
            yield* close(live);
            if (ended === undefined) return false;
            yield* deliver(live.session, live.name, ended);
            // The app was told that it may have been done. Why is for the wallet, which goes on.
            if (ended.fault !== undefined) {
              yield* Effect.logError(
                `The work of ${live.record.method} did not come to its end`,
                ended.fault,
              );
            }
            return true;
          }),
        ).pipe(
          // given up before it was begun: it still waits, unless what ended it found it taken
          Effect.onInterrupt(() => {
            live.taken = live.begun = false;
            return Effect.flatMap(
              Effect.orElseSucceed(isLeft(live), () => true),
              (isLeft) => (isLeft ? Effect.void : close(live)),
            );
          }),
        );
      });

    // --- a request ------------------------------------------------------------------------------

    const until = Effect.fnUntraced(function* (time: number) {
      yield* Effect.sleep(Math.max(0, time * 1000 - (yield* Clock.currentTimeMillis)));
    });

    /** Closes a request at its time. One that is begun is answered, though late. */
    const timing = (live: Live) =>
      Effect.gen(function* () {
        yield* until(live.record.expiry);
        if (!live.begun) yield* close(live);
      }).pipe(Effect.raceFirst(Deferred.await(live.over)), Effect.forkIn(live.session.scope));

    /**
     * Forgets a request once its time is over: until then it is known, should the relay give it
     * again.
     */
    const forgetting = (session: Kept, name: string, expiry: number) =>
      Effect.andThen(until(expiry + LATE), noted(records.remove(name))).pipe(
        Effect.forkIn(session.scope),
      );

    /** Has a request wait for its answer. */
    const open = Effect.fnUntraced(function* (
      session: Kept,
      name: string,
      record: Written,
      ask: Ask,
      size = sizeOf(record.params),
    ) {
      const over = Deferred.makeUnsafe<void>();
      const request: Request = {
        session: seen(session),
        chainId: record.chainId,
        method: record.method,
        params: record.params,
        ask,
        expiresAt: DateTime.makeUnsafe(record.expiry * 1000),
        answerWith: (work) => once(live, (restore) => perform(live, work, restore)),
        reject: Effect.suspend(() => Effect.asVoid(once(live, () => saidNo(live)))),
        over: Deferred.await(over),
      };
      const live: Live = {
        name,
        session,
        record,
        request,
        over,
        size,
        taken: false,
        begun: false,
      };
      lives.set(name, live);
      yield* waiting.add(request);
      yield* timing(live);
      if (isKept(record)) yield* forgetting(session, name, record.expiry);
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
    const crowded = (session: Kept, ask: Ask, size: number): Messages.Refusal | undefined => {
      const others = [...lives.values()].filter((live) => live.session === session);
      if (others.length >= MOST) {
        return refusal(codes.tooMany, `${MOST} requests of this app wait already`);
      }
      if (others.reduce((sum, live) => sum + live.size, size) > ROOM) {
        return refusal(
          codes.tooMany,
          "This request does not fit beside those of this app that wait already",
        );
      }
      const id = ask._tag === "Calls" ? ask.id : undefined;
      const isSame = ({ request: { ask } }: Live) => ask._tag === "Calls" && ask.id === id;
      return id !== undefined && others.some(isSame)
        ? refusal(codes.duplicateId, "A batch of this id waits for its answer already")
        : undefined;
    };

    /**
     * Writes down a request, unless another tab did, and says whether it still waits: the other tab
     * may be at it already. One that cannot be written down is answered: shown, it might be done
     * twice.
     */
    const isWaiting = Effect.fnUntraced(function* (session: Kept, name: string, record: Written) {
      const outcome = yield* Effect.gen(function* () {
        yield* alone(lockOf(name));
        const there = yield* records.get(name);
        if (there !== undefined) return there.state === "waiting";
        // a newer version of this wallet has it, and may have done it
        if (yield* records.isForeign(name)) return false;
        return yield* records.set(name, record).pipe(
          Effect.as(true),
          Effect.catch((error) =>
            Effect.andThen(Effect.logWarning(error.message, error), unwritten(name, record)),
          ),
        );
      }).pipe(Effect.scoped);
      if (typeof outcome === "boolean") return outcome;
      yield* deliver(session, name, { record: outcome });
      return false;
    });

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
      const size = sizeOf(params);
      const why = Result.isFailure(read) ? read.failure : crowded(session, read.success.ask, size);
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
      const chainId = batch?.chainId ?? read.success.chainId;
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
      if (!isKept(record) || (yield* isWaiting(session, name, record))) {
        yield* open(session, name, record, ask, size);
      }
    });

    // --- the next start -------------------------------------------------------------------------

    const restore = Effect.gen(function* () {
      const byTopic = new Map((yield* sessions.all).map((session) => [session.topic, session]));
      const topics = yield* sessions.topics;
      const now = yield* seconds;
      const left: Array<{ readonly name: string; readonly record: Written }> = [];
      for (const name of yield* records.names) {
        const record = yield* records.get(name);
        if (record === undefined) continue;
        if (!topics.has(record.topic) || record.expiry + LATE <= now) yield* records.remove(name);
        // of a session that another version wrote, it is that one's to answer
        else if (byTopic.has(record.topic)) left.push({ name, record });
      }
      left.sort((one, other) => one.record.since - other.record.since);
      for (const { name, record } of left) {
        const session = byTopic.get(record.topic)!;
        const goOn = (why?: Messages.Refusal) =>
          Effect.andThen(forgetting(session, name, record.expiry), resuming(session, name, why));
        if (record.state !== "waiting") {
          yield* goOn();
          continue;
        }
        const state = yield* Effect.option(sessions.current(session));
        if (state._tag === "None") continue;
        if (record.expiry <= now) {
          yield* forgetting(session, name, record.expiry);
          continue;
        }
        const read = reading(state.value.grants, record.chainId, record.method, record.params);
        // The session may have changed while the wallet was closed.
        if (Result.isFailure(read)) yield* goOn(read.failure);
        else yield* open(session, name, record, read.success.ask);
      }
    });

    yield* restore.pipe(noted, Effect.ensuring(ready.open), Effect.forkScoped);

    return {
      all: waiting.all,
      receive: (session, message) => {
        const told = (why: Messages.Refusal) => (error: unknown) =>
          Effect.andThen(
            Effect.logWarning(why.message, error),
            sessions.reply(session, message, Result.fail(why)),
          );
        return receive(session, message).pipe(
          // The store does not say whether it was answered: shown, it might be done twice.
          Effect.catch(told(unread)),
          // Something that breaks what reads it, such as a list in a list ten thousand times: what
          // this app asks next is still heard.
          Effect.catchDefect(
            told(refusal(codes.invalidParams, "The wallet cannot read this request")),
          ),
        );
      },
      answered: (session, id) =>
        Effect.suspend(() => {
          const live = lives.get(nameOf(session.topic, id));
          if (live === undefined || live.begun || !isKept(live.record)) return Effect.void;
          return records.get(live.name).pipe(
            Effect.flatMap((record) => (record?.state === "waiting" ? Effect.void : close(live))),
            noted,
          );
        }),
      ended: Effect.fnUntraced(function* (topic) {
        for (const live of lives.values()) {
          if (live.session.topic === topic && !live.begun) yield* close(live);
        }
        const names = (yield* Effect.orElseSucceed(records.names, () => [])).filter((name) =>
          name.startsWith(`${topic}/`),
        );
        yield* Effect.forEach(names, (name) => noted(records.remove(name)), { discard: true });
      }),
    };
  });
