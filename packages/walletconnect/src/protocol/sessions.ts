/**
 * The sessions of one side: which there are, what is kept of each, and how each ends.
 *
 * ```text
 * join(room)             its topic is listened to. Nothing is kept yet
 * keep(session, record)  the two sides agreed: it is written, and is one of `all`
 * change(session, to)    what one side changed: written, then told to who renders it
 * end(session)           forgotten, and no longer listened to. The other side is told within
 *                        five seconds, or else the next time this program starts
 *
 * at the start           every session that was kept is listened to again, for as long as it takes
 * at its expiry          a session ends by itself, on each side
 * wc_sessionDelete       the other side ended it, or another tab of this one: forgotten
 * wc_sessionExtend       it lasts seven more days
 * wc_sessionPing         answered
 * ```
 */
import {
  Clock,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Result,
  Schedule,
  Schema,
  Scope,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import type { RelayError } from "../relay/errors.ts";
import type { Relay } from "../relay/service.ts";
import type { Channel, Room } from "./channel.ts";
import { WalletConnectError } from "./errors.ts";
import * as Messages from "./messages.ts";
import { Metadata } from "./metadata.ts";
import { Grant } from "./namespaces.ts";
import * as Read from "./read.ts";
import * as Store from "./store.ts";

/** A key: text in a store, and `Redacted` as soon as it is read. */
const Key = Schema.RedactedFromValue(Schema.Uint8ArrayFromHex, { label: "key" });

/** What both sides keep of a session. */
export const fields = {
  topic: Schema.String,
  key: Key,
  /** The identity at the relay it was made under: under another one, it hears nothing. */
  relay: Schema.String,
  peer: Metadata,
  grants: Schema.Array(Grant),
  /** Seconds since 1970. */
  expiry: Schema.Int,
  /** Milliseconds since 1970: the latest is the first of the list. */
  since: Schema.Int,
};

const Kept = Schema.Struct(fields);
export type Kept = typeof Kept.Type;

/** A session that is over, whose other side was not told yet. */
const Leaving = Schema.Struct({ key: Key, until: Schema.Int });

export interface Session<A> extends Room {
  /** Open for as long as its topic is listened to. */
  readonly scope: Scope.Closeable;
  /** What is kept of it: nothing before the two sides agreed, nor once it is over. */
  readonly record: SubscriptionRef.SubscriptionRef<A | undefined>;
  /** Done once its topic is listened to. Another takes its place after a failure. */
  heard: Deferred.Deferred<void, RelayError>;
  /** One record is written at a time, and none after it was removed. */
  readonly writing: Semaphore.Semaphore;
}

export interface Sessions<A> {
  /** Those of the store, read again: another tab may have made one, or ended one. */
  readonly all: Effect.Effect<ReadonlyArray<Session<A>>, WalletConnectError>;
  /** Once at first, then each time one is made, changed or ended. */
  readonly changes: Stream.Stream<unknown>;
  readonly join: (room: Room) => Effect.Effect<Session<A>, RelayError>;
  readonly keep: (session: Session<A>, record: A) => Effect.Effect<void, WalletConnectError>;
  readonly change: (session: Session<A>, to: (now: A) => A) => Effect.Effect<void>;
  readonly end: (session: Session<A>) => Effect.Effect<void>;
  /** Asks the other side. What it gives waits for the answer. */
  readonly ask: (
    session: Session<A>,
    method: string,
    params: object,
    ttl?: number,
  ) => Effect.Effect<
    Effect.Effect<unknown, Messages.Refusal>,
    RelayError | WalletConnectError | Messages.Refusal
  >;
  /** Answers a request of the other side. An answer that cannot be sent is logged. */
  readonly reply: (
    session: Session<A>,
    request: Messages.Request,
    outcome: Result.Result<unknown, Messages.Refusal>,
  ) => Effect.Effect<void>;
}

const DAY = 24 * 60 * 60 * 1000;

/** Between two attempts to listen: a relay that is away for long is asked less, once a minute at least. */
const pauses = Schedule.min([Schedule.exponential("1 second"), Schedule.spaced("1 minute")]);

const disconnected = { code: 6000, message: "User disconnected." };

export const make = <A extends Kept>(options: {
  readonly channel: Channel;
  readonly relay: Relay["Service"];
  readonly store: KeyValueStore;
  /** Where the records of this side are: `walletconnect/app/`. */
  readonly folder: string;
  readonly schema: Schema.Codec<A, unknown>;
  /** What the other side asks, beside what every session answers. */
  readonly receive: (session: Session<A>, request: Messages.Request) => Effect.Effect<void>;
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

    /** Something that went wrong where nobody waits: it is said, and the program goes on. */
    const noted = <E extends { readonly message: string }>(work: Effect.Effect<void, E>) =>
      Effect.catch(work, (error) => Effect.logWarning(error.message, error));

    const seconds = Effect.map(Clock.currentTimeMillis, (now) => Math.floor(now / 1000));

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
      yield* noted(session.writing.withPermit(records.remove(session.topic)));
    }, Effect.uninterruptible);

    /** Tells the other side that a session is over, and forgets that it had to be told. */
    const farewell = (room: Room) =>
      channel.tell(room, "wc_sessionDelete", disconnected).pipe(
        Effect.andThen(leaving.remove(room.topic)),
        Effect.catch((error) => Effect.logDebug(`Not told yet: ${error.message}`)),
      );

    const end = Effect.fnUntraced(function* (session: Session<A>) {
      if (gone.has(session.topic)) return;
      const { topic, key } = session;
      yield* noted(leaving.set(topic, { key, until: (yield* Clock.currentTimeMillis) + DAY }));
      yield* forget(session);
      const saying = yield* Effect.forkIn(farewell({ topic, key }), scope);
      yield* Effect.timeoutOption(Fiber.await(saying), "5 seconds");
    }, Effect.uninterruptible);

    // --- what the other side says --------------------------------------------------------------

    const change = Effect.fnUntraced(function* (session: Session<A>, to: (now: A) => A) {
      const before = recordOf(session);
      if (before === undefined) return;
      const after = to(before);
      if (after === before) return;
      yield* SubscriptionRef.set(session.record, after);
      options.changed(session, before, after);
      yield* told;
      // what is written is the record as it is by then: of two changes, the last one stays
      const write = Effect.suspend(() => {
        const now = recordOf(session);
        return now === undefined ? Effect.void : records.set(session.topic, now);
      });
      yield* noted(session.writing.withPermit(write));
    });

    const reply: Sessions<A>["reply"] = (session, request, outcome) =>
      noted(channel.answer(session, request, outcome));

    const receive = (session: Session<A>) => (request: Messages.Request) => {
      switch (request.method) {
        case "wc_sessionPing":
          return reply(session, request, Result.succeed(true));
        case "wc_sessionDelete":
          return forget(session);
        case "wc_sessionExtend":
          return Effect.gen(function* () {
            const latest = (yield* seconds) + Messages.SESSION_TTL;
            // the specification has the new expiry in it, and the SDK leaves each side to count
            const asked = Read.count(Read.fields(request.params)["expiry"]) ?? latest;
            yield* change(session, (now) => ({
              ...now,
              expiry: Math.max(now.expiry, Math.min(asked, latest)),
            }));
            yield* reply(session, request, Result.succeed(true));
          });
        default:
          return options.receive(session, request);
      }
    };

    // --- the beginning ------------------------------------------------------------------------

    const open = (room: Room, record: A | undefined): Effect.Effect<Session<A>> =>
      Effect.gen(function* () {
        return {
          topic: room.topic,
          key: room.key,
          scope: yield* Scope.fork(scope),
          record: yield* SubscriptionRef.make(record),
          heard: Deferred.makeUnsafe<void, RelayError>(),
          writing: Semaphore.makeUnsafe(1),
        };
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
          .listen(session, receive(session))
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

    const all = Effect.gen(function* () {
      const names = new Set(yield* records.names);
      for (const session of known.values()) {
        if (!names.has(session.topic)) yield* forget(session);
      }
      let found = false;
      for (const name of names) {
        if (known.has(name) || gone.has(name)) continue;
        const record = yield* records.get(name);
        if (record === undefined) continue;
        if (record.expiry <= (yield* seconds)) yield* records.remove(name);
        else {
          yield* restore(record);
          found = true;
        }
      }
      if (found) yield* told;
      return [...known.values()].sort(
        (one, other) => (recordOf(other)?.since ?? 0) - (recordOf(one)?.since ?? 0),
      );
    }).pipe(Effect.uninterruptible, Semaphore.withPermit(reading));

    yield* Effect.gen(function* () {
      yield* noted(Effect.asVoid(all));
      yield* noted(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          for (const topic of yield* leaving.names) {
            const left = yield* leaving.get(topic);
            if (left === undefined || left.until <= now) yield* leaving.remove(topic);
            else yield* farewell({ topic, key: left.key });
          }
        }),
      );
    }).pipe(Effect.forkScoped);

    return {
      all,
      changes: SubscriptionRef.changes(version),
      join,
      keep,
      change,
      end,
      reply,
      ask: Effect.fnUntraced(function* (session, method, params, ttl) {
        const record = recordOf(session);
        if (record === undefined || record.expiry <= (yield* seconds)) {
          return yield* new WalletConnectError({
            reason: "Ended",
            message: "This WalletConnect session is over: connect again",
          });
        }
        if ((yield* relay.id) !== record.relay) {
          return yield* new WalletConnectError({
            reason: "Ended",
            message:
              "This WalletConnect session was made under another identity at the relay, and hears nothing under this one. The identity is kept in the KeyValueStore given to the relay: give it the one the sessions are in. Then disconnect this session, and connect again",
          });
        }
        yield* Effect.suspend(() => Deferred.await(session.heard));
        return yield* channel.ask(session, method, params, ttl);
      }),
    };
  });
