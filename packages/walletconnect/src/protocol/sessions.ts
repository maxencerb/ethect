/**
 * The sessions of one side: which there are, what is kept of each, and how each ends.
 *
 * ```text
 * join(room)             its topic is listened to. Nothing is kept yet
 * keep(session, record)  the two sides agreed: it is written, and is one of `all`
 * change(session, to)    what one side changed: written, then told to who renders it
 * end(session)           forgotten, and no longer listened to. The other side is told within
 *                        five seconds, or else the next time this program starts
 * leave(room)            the same, for a room the other side has a session in, and this one has none
 *                        Both say why, when there is something to say
 * forget(session)        forgotten, and nobody is told: the other side has none, or said so first
 *
 * at the start           every session that was kept is listened to again, for as long as it takes
 * at its expiry          a session ends by itself, on each side
 * wc_sessionDelete       the other side ended it, or another tab of this one: forgotten
 * wc_sessionExtend       it lasts seven more days
 * wc_sessionPing         answered
 * ```
 *
 * Once the layer is closed, a session is asked nothing more: it is there for the next start.
 */
import {
  Clock,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Result,
  Schema,
  Scope,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import type { RelayError } from "../relay/errors.ts";
import { alone } from "../relay/locks.ts";
import { pauses } from "../relay/pauses.ts";
import type { Relay } from "../relay/service.ts";
import { type AskOptions, type Channel, over, type Room } from "./channel.ts";
import { WalletConnectError } from "./errors.ts";
import * as Messages from "./messages.ts";
import { Metadata } from "./metadata.ts";
import * as Namespaces from "./namespaces.ts";
import { noted } from "./noted.ts";
import * as Params from "./params.ts";
import { seconds } from "./seconds.ts";
import * as Store from "./store.ts";

/** What both sides keep of a session. */
export const fields = {
  topic: Schema.String,
  key: Store.Key,
  /** The identity at the relay it was made under: under another one, it hears nothing. */
  relay: Schema.String,
  peer: Metadata,
  grants: Schema.Array(Namespaces.Grant),
  /** Seconds since 1970. */
  expiry: Schema.Int,
  /** Milliseconds since 1970: the latest is the first of the list. */
  since: Schema.Int,
  /** The id of the last message of the other side that was applied, by what it changed. */
  applied: Schema.Record(Schema.String, Schema.Number),
};

export const Record = Schema.Struct(fields);
export type Record = typeof Record.Type;

/** Whether a message comes after the last one of its kind, by the ids of both. */
export const isLate = (
  { applied }: Pick<Record, "applied">,
  kind: string,
  order: number,
): boolean => order <= (applied[kind] ?? 0);

/** What a session allows, as either side gives it. Nothing, once it is over. */
export const approvedOf = (
  { expiry, grants }: Pick<Record, "expiry" | "grants"> = { grants: [], expiry: 0 },
) => ({
  ...Namespaces.whole(grants),
  expiresAt: DateTime.makeUnsafe(expiry * 1000),
});

/** A session that is over, whose other side was not told yet. */
const Leaving = Schema.Struct({ key: Store.Key, until: Schema.Int });

export interface Session<A> extends Room {
  /** Open for as long as its topic is listened to. */
  readonly scope: Scope.Closeable;
  /** What is kept of it: nothing before the two sides agreed, nor once it is over. */
  readonly record: SubscriptionRef.SubscriptionRef<A | undefined>;
  /** Done once its topic is listened to. Another takes its place after a failure. */
  heard: Deferred.Deferred<void, RelayError>;
  /** One record is written at a time in this tab, and none after it was removed. */
  readonly writing: Semaphore.Semaphore;
}

export interface Sessions<A> {
  /** Those of the store, read again: another tab may have made one, or ended one. */
  readonly all: Effect.Effect<ReadonlyArray<Session<A>>, WalletConnectError>;
  /**
   * The topics of those of the store, one that another version of this package wrote included: it is
   * not of `all`, and what is kept of it is not to be forgotten.
   */
  readonly topics: Effect.Effect<ReadonlySet<string>, WalletConnectError>;
  /** Those of the last time the store was read, and what happened since. */
  readonly known: () => ReadonlyArray<Session<A>>;
  /** What is kept of a session, or why nothing more can be asked of it. */
  readonly current: (session: Session<A>) => Effect.Effect<A, WalletConnectError>;
  /**
   * The same, of a session that can ask the other side. One that was made under another identity at
   * the relay hears nothing, and fails with `deaf`.
   */
  readonly speaking: (session: Session<A>) => Effect.Effect<A, RelayError | WalletConnectError>;
  /** What the store has of a session: another tab may have changed it, or ended it. */
  readonly stored: (session: Session<A>) => Effect.Effect<A | undefined, WalletConnectError>;
  /**
   * Takes what another tab wrote of a session, if it came after the last message of that kind this
   * one knows of. Nothing is written: the store has it.
   */
  readonly adopt: (session: Session<A>, kind: string) => Effect.Effect<void>;
  /** Once at first, then each time one is made, changed or ended. */
  readonly changes: Stream.Stream<unknown>;
  readonly join: (room: Room) => Effect.Effect<Session<A>, RelayError>;
  readonly keep: (session: Session<A>, record: A) => Effect.Effect<void, WalletConnectError>;
  readonly change: (session: Session<A>, to: (now: A) => A) => Effect.Effect<void>;
  readonly end: (session: Session<A>, why?: Why) => Effect.Effect<void>;
  readonly forget: (session: Session<A>) => Effect.Effect<void>;
  /** Tells the other side that nobody is there, within five seconds or at the next start. */
  readonly leave: (room: Room, why?: Why) => Effect.Effect<void>;
  /**
   * Reads what the relay keeps for a session, before something is sent that must not go out once
   * the other side ended it: that may have been said while this program was away.
   */
  readonly catchUp: (session: Session<A>) => Effect.Effect<void, RelayError | WalletConnectError>;
  /** An id for `ask`, for whoever has to know it before the other side is asked. */
  readonly nextId: Channel["nextId"];
  /** Asks the other side. What it gives waits for the answer. */
  readonly ask: (
    session: Session<A>,
    method: string,
    params: object,
    options?: AskOptions,
  ) => Effect.Effect<
    Effect.Effect<unknown, Messages.Refusal>,
    RelayError | WalletConnectError | Messages.Refusal
  >;
  /** Says something nobody answers. */
  readonly tell: (
    session: Session<A>,
    method: string,
    params: object,
  ) => Effect.Effect<void, RelayError | WalletConnectError | Messages.Refusal>;
  /** Answers a request of the other side. An answer that cannot be sent is logged. */
  readonly reply: (
    session: Session<A>,
    request: Messages.Request,
    outcome: Result.Result<unknown, Messages.Refusal>,
  ) => Effect.Effect<void>;
}

const DAY = 24 * 60 * 60 * 1000;

/** Why a session ends, as the other side is told. */
export type Why = Pick<Messages.Refusal, "code" | "message">;

const disconnected: Why = { code: 6000, message: "User disconnected." };

/** Why nothing can be asked of a session that is over. */
const ended = new WalletConnectError({
  reason: { _tag: "Ended" },
  message: "This WalletConnect session is over: connect again",
});

/** Why nothing can be asked of a session that was made under another identity at the relay. */
export const deaf = new WalletConnectError({
  reason: { _tag: "Ended" },
  message:
    "This WalletConnect session was made on another relay, or under another identity at the relay, and hears nothing here. The identity is kept in the KeyValueStore given to the relay: give it the one the sessions are in. Then disconnect this session, and connect again",
});

/** Why nothing can be asked of a session of a layer that is closed. */
export const closed = new WalletConnectError({
  reason: { _tag: "Closed" },
  message:
    "This WalletConnect layer is closed: use the session inside the program the layer is given to, or keep the layer open with a ManagedRuntime",
});

export const make = <A extends Record>(options: {
  readonly channel: Channel;
  readonly relay: Relay["Service"];
  readonly store: KeyValueStore;
  /** Where the records of this side are: `walletconnect/app/`. */
  readonly folder: string;
  readonly schema: Schema.Codec<A, unknown>;
  /** What the other side is told of an end that has no other reason, now or at the next start. */
  readonly farewell?: Why;
  /** What the other side asks, beside what every session answers. */
  readonly receive: (session: Session<A>, request: Messages.Request) => Effect.Effect<void>;
  /** Called with what `wc_sessionDelete` says, before the session is forgotten. */
  readonly deleted?: (session: Session<A>, request: Messages.Request) => void;
  /** Called with the id of an answer to what was asked in another tab of this side. */
  readonly answered?: (session: Session<A>, id: Messages.Id) => Effect.Effect<void>;
  /**
   * What a session is, from what another tab wrote of it and what this one knows. It gives `here`
   * itself when there is nothing to learn. Default: `here`.
   */
  readonly joined?: (there: A, here: A) => A;
  /** Called as soon as a record changed, and with nothing once the session is over. */
  readonly changed: (session: Session<A>, before: A, after: A | undefined) => void;
}): Effect.Effect<Sessions<A>, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { channel, relay } = options;
    const scope = yield* Effect.scope;
    const records = Store.collection(options.store, `${options.folder}session/`, options.schema);
    const leaving = Store.collection(options.store, `${options.folder}leaving/`, Leaving);
    const known = new Map<string, Session<A>>();
    /** The topics of the sessions that ended here: their records may still be on their way out. */
    const gone = new Set<string>();
    const version = yield* SubscriptionRef.make(0);
    const told = SubscriptionRef.update(version, (count) => count + 1);
    const recordOf = (session: Session<A>) => SubscriptionRef.getUnsafe(session.record);
    const isClosed = () => scope.state._tag === "Closed";

    /** One record is written at a time, here and in the other tabs that share the store. */
    const writing = <B, E>(session: Session<A>, work: Effect.Effect<B, E>) =>
      session.writing.withPermit(
        Effect.scoped(Effect.andThen(alone(records.lockOf(session.topic)), work)),
      );

    // --- the end ------------------------------------------------------------------------------

    /** Closed by the scope of the layer: what ends a session may run in the session itself. */
    const close = (session: Session<A>) =>
      Effect.forkIn(Scope.close(session.scope, Exit.void), scope);

    const forget = Effect.fnUntraced(function* (session: Session<A>) {
      const record = recordOf(session);
      if (known.get(session.topic) === session) known.delete(session.topic);
      gone.add(session.topic);
      yield* close(session);
      if (record === undefined) return;
      yield* SubscriptionRef.set(session.record, undefined);
      options.changed(session, record, undefined);
      yield* told;
      yield* noted(writing(session, records.remove(session.topic)));
    }, Effect.uninterruptible);

    /** Tells the other side that a session is over, and forgets that it had to be told. */
    const farewell = (room: Room, { code, message }: Why = options.farewell ?? disconnected) =>
      channel.tell(room, "wc_sessionDelete", { code, message }).pipe(
        Effect.andThen(leaving.remove(room.topic)),
        Effect.catch((error) => Effect.logDebug(`Not told yet: ${error.message}`)),
      );

    /** `forgetting` runs once it is written that the other side is to be told, and before it is. */
    const leave = Effect.fnUntraced(function* (
      { key, topic }: Room,
      why?: Why,
      forgetting: Effect.Effect<void> = Effect.void,
    ) {
      yield* noted(leaving.set(topic, { key, until: (yield* Clock.currentTimeMillis) + DAY }));
      yield* forgetting;
      const saying = yield* Effect.forkIn(farewell({ topic, key }, why), scope);
      yield* Effect.timeoutOption(Fiber.await(saying), "5 seconds");
    }, Effect.uninterruptible);

    const end = (session: Session<A>, why?: Why) =>
      Effect.suspend(() =>
        gone.has(session.topic) ? Effect.void : leave(session, why, forget(session)),
      );

    // --- what the other side says --------------------------------------------------------------

    const become = (session: Session<A>, before: A, after: A) =>
      Effect.gen(function* () {
        yield* SubscriptionRef.set(session.record, after);
        options.changed(session, before, after);
        yield* told;
      });

    const change = Effect.fnUntraced(function* (session: Session<A>, to: (now: A) => A) {
      const before = recordOf(session);
      if (before === undefined) return;
      const after = to(before);
      if (after === before) return;
      yield* become(session, before, after);
      // What is written is the record as it is by then: of two changes, the last one stays. One
      // that is no longer there was removed by another tab: written again, it would come back. What
      // another tab heard, and this one did not, is not written over, nor what a tab of another
      // version wrote: this one goes on with what it knows.
      const write = Effect.gen(function* () {
        const there = yield* records.get(session.topic);
        const now = recordOf(session);
        if (there === undefined) return yield* records.isForeign(session.topic);
        if (now === undefined) return true;
        const all = options.joined?.(there, now) ?? now;
        if (all !== now) yield* become(session, now, all);
        yield* records.set(session.topic, all);
        return true;
      });
      const kept = yield* Effect.catch(writing(session, write), (error) =>
        Effect.as(Effect.logWarning(error.message, error), true),
      );
      if (!kept) yield* forget(session);
    });

    const reply: Sessions<A>["reply"] = (session, request, outcome) =>
      noted(channel.answer(session, request, outcome));

    const receive = (session: Session<A>) => (request: Messages.Request) => {
      switch (request.method) {
        case "wc_sessionPing":
          return reply(session, request, Result.succeed(true));
        case "wc_sessionDelete":
          options.deleted?.(session, request);
          return forget(session);
        case "wc_sessionExtend":
          return Effect.gen(function* () {
            const order = Messages.orderOf(request.id);
            if (order === undefined) {
              return yield* reply(session, request, Result.fail(Messages.unordered.extend));
            }
            const latest = (yield* seconds) + Messages.SESSION_TTL;
            const { expiry: asked = latest } = Params.extend(request.params);
            // one that was applied is given again by a relay, and answered again
            yield* change(session, (now) =>
              isLate(now, "extend", order)
                ? now
                : {
                    ...now,
                    expiry: Math.max(now.expiry, Math.min(asked, latest)),
                    applied: { ...now.applied, extend: order },
                  },
            );
            yield* reply(session, request, Result.succeed(true));
          });
        default:
          return options.receive(session, request);
      }
    };

    // --- the beginning ------------------------------------------------------------------------

    const open = (room: Room, record: A | undefined): Effect.Effect<Session<A>> =>
      Effect.gen(function* () {
        const session: Session<A> = {
          topic: room.topic,
          key: room.key,
          scope: yield* Scope.fork(scope),
          record: yield* SubscriptionRef.make(record),
          heard: Deferred.makeUnsafe<void, RelayError>(),
          writing: Semaphore.makeUnsafe(1),
        };
        // who waits for its topic goes on, and finds that nobody listens to it any more
        yield* Scope.addFinalizer(
          session.scope,
          Effect.suspend(() => Deferred.succeed(session.heard, undefined)),
        );
        return session;
      });

    /** Ends a session once its time is over, which the wallet may put off until then. */
    const expiring = (session: Session<A>) =>
      Effect.gen(function* () {
        while (true) {
          const record = recordOf(session);
          if (record === undefined) return;
          const left = record.expiry * 1000 - (yield* Clock.currentTimeMillis);
          if (left <= 0) return yield* forget(session);
          // a timer of a browser holds 24 days at most
          yield* Effect.sleep(Math.min(left, DAY));
        }
      }).pipe(Effect.forkIn(session.scope));

    const listen = (session: Session<A>) =>
      Effect.gen(function* () {
        const attempt = yield* Scope.fork(session.scope);
        const exit = yield* channel
          .listen(session, receive(session), {
            answered: (id) => options.answered?.(session, id) ?? Effect.void,
          })
          .pipe(Scope.provide(attempt), Effect.exit);
        const { heard } = session;
        if (Exit.isFailure(exit)) {
          yield* Scope.close(attempt, exit);
          session.heard = Deferred.makeUnsafe();
        }
        yield* Deferred.done(heard, exit);
        return yield* exit;
      });

    const join = (room: Room) =>
      Effect.gen(function* () {
        const session = yield* open(room, undefined);
        yield* listen(session).pipe(Effect.onError(() => Scope.close(session.scope, Exit.void)));
        return session;
      });

    // One at a time: a session that is being written is not yet known, nor another tab's.
    const reading = yield* Semaphore.make(1);

    const keep = Effect.fnUntraced(
      function* (session: Session<A>, record: A) {
        yield* records.set(session.topic, record);
        yield* SubscriptionRef.set(session.record, record);
        known.set(session.topic, session);
        yield* expiring(session);
        yield* told;
      },
      Effect.uninterruptible,
      Semaphore.withPermit(reading),
    );

    const restore = Effect.fnUntraced(function* (record: A) {
      const session = yield* open(record, record);
      known.set(session.topic, session);
      yield* expiring(session);
      yield* listen(session).pipe(
        Effect.tapError((error) => Effect.logDebug(error.message)),
        Effect.retry(pauses),
        Effect.ignore,
        Effect.forkIn(session.scope),
      );
    });

    const listed = () =>
      [...known.values()].sort(
        (one, other) => (recordOf(other)?.since ?? 0) - (recordOf(one)?.since ?? 0),
      );

    const all = Effect.gen(function* () {
      if (isClosed()) return yield* closed;
      const names = new Set(yield* records.names);
      for (const session of known.values()) {
        if (!names.has(session.topic)) yield* forget(session);
      }
      const left = new Set(yield* leaving.names);
      let found = false;
      for (const name of names) {
        if (known.has(name) || gone.has(name)) continue;
        // Over, and written again by a tab that did not know it yet.
        if (left.has(name)) {
          yield* records.remove(name);
          continue;
        }
        const record = yield* records.get(name);
        if (record === undefined) continue;
        if (record.expiry <= (yield* seconds)) yield* records.remove(name);
        else {
          yield* restore(record);
          found = true;
        }
      }
      if (found) yield* told;
      return listed();
    }).pipe(Effect.uninterruptible, Semaphore.withPermit(reading));

    const current = Effect.fnUntraced(function* (session: Session<A>) {
      if (isClosed()) return yield* closed;
      const record = recordOf(session);
      if (record === undefined || record.expiry <= (yield* seconds)) {
        return yield* ended;
      }
      return record;
    });

    yield* Effect.gen(function* () {
      yield* noted(Effect.asVoid(all));
      yield* noted(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          for (const topic of yield* leaving.names) {
            const left = yield* leaving.get(topic);
            if (left === undefined) continue;
            if (left.until <= now) yield* leaving.remove(topic);
            else yield* farewell({ topic, key: left.key });
          }
        }),
      );
    }).pipe(Effect.forkScoped);

    const speaking = Effect.fnUntraced(function* (session: Session<A>) {
      const record = yield* current(session);
      return (yield* relay.id) === record.relay ? record : yield* deaf;
    });

    return {
      all,
      topics: Effect.map(
        records.names,
        (names) => new Set(names.filter((topic) => !gone.has(topic))),
      ),
      known: listed,
      current,
      speaking,
      stored: ({ topic }) => records.get(topic),
      adopt: Effect.fnUntraced(function* (session, kind) {
        const there = yield* Effect.orElseSucceed(records.get(session.topic), () => undefined);
        const here = recordOf(session);
        if (there === undefined || here === undefined) return;
        if (isLate(here, kind, there.applied[kind] ?? 0)) return;
        yield* become(session, here, there);
      }),
      changes: SubscriptionRef.changes(version),
      join,
      keep,
      change,
      end,
      forget,
      leave: (room, why) => leave(room, why),
      reply,
      catchUp: Effect.fnUntraced(function* (session) {
        yield* speaking(session);
        yield* Effect.suspend(() => Deferred.await(session.heard));
        yield* relay.refresh(session.topic);
      }),
      nextId: channel.nextId,
      ask: Effect.fnUntraced(function* (session, method, params, options) {
        yield* speaking(session);
        yield* Effect.suspend(() => Deferred.await(session.heard));
        // over since it was looked at, a moment ago
        return yield* Effect.mapError(channel.ask(session, method, params, options), (error) =>
          error === over ? (isClosed() ? closed : ended) : error,
        );
      }),
      tell: Effect.fnUntraced(function* (session, method, params) {
        yield* speaking(session);
        yield* channel.tell(session, method, params);
      }),
    };
  });
