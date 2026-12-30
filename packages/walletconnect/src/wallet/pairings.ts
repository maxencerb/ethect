/**
 * The codes a wallet read, and what their apps propose.
 *
 * ```text
 * pair(uri)     the code's topic is listened to, and the proposal of the app is there
 *               the relay does not have the topic in 10 seconds   `Unreachable`: the code is not to blame
 *               it does, and no proposal in 10 seconds            `NoAnswer`: the code was used, or its
 *                                                                 page is closed
 *               one that needs what no wallet of Ethereum has   refused, `Unsupported`
 *
 * approve       a key pair is drawn. The two sides now share a key, and a topic
 *               the yes is written beside the code, then the session. Its topic is listened to
 *               wc_sessionSettle → the session's topic: what is approved
 *               the public key → the pairing's topic: only now can the app read the first
 *               the app refuses what it got   the session is forgotten
 *
 * the next start    a code whose person has not answered yet: its proposal is there again
 *                   one whose yes was cut off: the same is said to the app once more. An app that
 *                   has the session already listens to its code no more
 *                   the same, and its code is too old by then: the session is ended, and the app
 *                   told. It may never have had it
 * ```
 *
 * The app answers when it can: on a phone its page sleeps while the wallet is in front. So
 * `approve` does not wait for it.
 */
import {
  Clock,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  identity,
  Option,
  Result,
  Schema,
  Scope,
} from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import * as Channel from "../protocol/channel.ts";
import { unsupported, WalletConnectError } from "../protocol/errors.ts";
import { bytes32 } from "../protocol/hex.ts";
import * as Keys from "../protocol/keys.ts";
import * as Messages from "../protocol/messages.ts";
import type { Metadata } from "../protocol/metadata.ts";
import * as Namespaces from "../protocol/namespaces.ts";
import { noted } from "../protocol/noted.ts";
import * as Read from "../protocol/read.ts";
import { seconds } from "../protocol/seconds.ts";
import { closed, type Session as KeptSession, type Sessions } from "../protocol/sessions.ts";
import type { Kept as Record } from "../protocol/sessions.ts";
import * as Store from "../protocol/store.ts";
import * as Uri from "../protocol/uri.ts";
import { RelayError } from "../relay/errors.ts";
import { alone } from "../relay/locks.ts";
import { pauses } from "../relay/pauses.ts";
import type { Relay } from "../relay/service.ts";
import { methods } from "./methods.ts";
import type { Offer, Proposal, Session, Wallet } from "./service.ts";
import * as Waiting from "./waiting.ts";

type Kept = KeptSession<Record>;
type Failure = WalletConnectError | RelayError;

/** A yes as it is told: what is approved, then the key to read it with. */
const Yes = Schema.Struct({
  /** The topic of its session. A yes with no session was told to nobody. */
  session: Schema.String,
  publicKey: Schema.String,
  /** Of `wc_sessionSettle`. */
  params: Schema.Record(Schema.String, Schema.Unknown),
});
type Yes = typeof Yes.Type;

/** A code that was read, until its proposal is answered. */
const Code = Schema.Struct({
  key: Store.Key,
  relay: Schema.String,
  /** Seconds since 1970. */
  expiry: Schema.Int,
  proposal: Schema.optionalKey(
    Schema.Struct({
      id: Schema.Union([Schema.Number, Schema.String]),
      params: Schema.Unknown,
    }),
  ),
  /** Written before the app is told, and gone with the code once it was. */
  yes: Schema.optionalKey(Yes),
});
type Code = typeof Code.Type;

/** A code this program listens to. */
interface Open {
  readonly room: Channel.Room;
  readonly scope: Scope.Closeable;
  /** Done once its proposal is there, or with why there is none. */
  readonly proposed: Deferred.Deferred<void, Failure>;
  /** Done once nobody waits for an answer. */
  readonly over: Deferred.Deferred<void>;
}

/**
 * How long an app has to be heard, once the relay listens: it proposed before it showed its code.
 */
const PROPOSING = "10 seconds";

const silent = new WalletConnectError({
  reason: { _tag: "NoAnswer" },
  message:
    "The app that shows this code says nothing: the code was used already, or its page is closed. Show a new code in the app",
});

/** How long the relay has to listen to a code. Its own limit is longer, for one who can wait. */
const REACHING = "10 seconds";

const away = new RelayError({
  reason: { _tag: "Unreachable" },
  message:
    "The relay cannot be reached: it did not answer in 10 seconds. Nothing was sent. The code may still be good: read it again once the network is back",
});

const ended = new WalletConnectError({
  reason: { _tag: "Ended" },
  message:
    "This proposal is over: it was answered, or its code is too old. Show a new code in the app",
});

/** The part of an offer that an app asked for. */
const agreed = (asked: Namespaces.Asked, offer: Offer) =>
  Namespaces.agreed(asked, {
    chains: offer.chains.map(({ id }) => id),
    accounts: offer.accounts,
    methods: offer.methods ?? methods,
  });

/** Whether nothing was sent, for a relay that is away. */
const isUnreachable = (error: Failure | Messages.Refusal) =>
  error._tag === "RelayError" && error.reason._tag === "Unreachable";

export interface Pairings {
  readonly pair: Wallet["Service"]["pair"];
  readonly proposals: Wallet["Service"]["proposals"];
}

export const make = ({
  channel,
  metadata,
  refused,
  relay,
  seen,
  sessions,
  store,
  undone,
}: {
  readonly channel: Channel.Channel;
  readonly relay: Relay["Service"];
  readonly store: KeyValueStore;
  readonly metadata: Metadata;
  readonly sessions: Sessions<Record>;
  readonly seen: (session: Kept) => Session;
  /** Told before a session is forgotten that the app refused. */
  readonly refused: (session: Kept) => void;
  /** The same, of one that is taken back: its app was not told, or nobody knows. */
  readonly undone: (session: Kept) => void;
}): Effect.Effect<Pairings, never, Scope.Scope> =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const codes = Store.collection(store, "walletconnect/wallet/code/", Code);
    const waiting = yield* Waiting.make<Proposal>();
    const open = new Map<string, Open>();
    // What cannot be written is logged: a code works as long as this program does.
    const { lockOf } = codes;

    /** The code is used, or too old: it is forgotten. */
    const close = Effect.fnUntraced(function* (code: Open) {
      const { topic } = code.room;
      if (open.get(topic) === code) open.delete(topic);
      yield* Deferred.succeed(code.over, undefined);
      yield* Deferred.fail(code.proposed, ended);
      yield* noted(codes.remove(topic));
      yield* Effect.forkIn(Scope.close(code.scope, Exit.void), scope);
    }, Effect.uninterruptible);

    /** Answers the app, while its code is good. Whoever waits for this does so for 5 seconds. */
    const answer = Effect.fnUntraced(function* (
      room: Channel.Room,
      request: Messages.Request,
      outcome: Result.Result<unknown, Messages.Refusal>,
    ) {
      const sending = channel.answer(room, request, outcome).pipe(
        Effect.retry({
          while: isUnreachable,
          schedule: pauses,
        }),
        Effect.timeoutOption(Messages.PROPOSAL_TTL * 1000),
        Effect.catch((error) => Effect.logWarning(error.message, error)),
      );
      yield* Effect.timeoutOption(Fiber.await(yield* Effect.forkIn(sending, scope)), "5 seconds");
    });

    // --- a yes ----------------------------------------------------------------------------------

    /** Tells the app of a session. What it gives waits for what the app says to it. */
    const tell = Effect.fnUntraced(function* (
      room: Channel.Room,
      request: Pick<Messages.Request, "id">,
      session: Kept,
      { params, publicKey }: Yes,
    ) {
      const settled = yield* sessions.ask(session, "wc_sessionSettle", params);
      yield* channel.answer(
        room,
        { _tag: "Request", id: request.id, method: "wc_sessionPropose", params: null },
        Result.succeed({ relay: { protocol: "irn" }, responderPublicKey: publicKey }),
      );
      return settled;
    });

    /**
     * Makes the session, and tells the app. What fails before the app knows of it leaves nothing.
     */
    const settle = Effect.fnUntraced(function* (
      code: Open,
      kept: Code,
      request: Messages.Request,
      app: Metadata,
      grant: Namespaces.Grant,
      offer: Offer,
    ) {
      const own = yield* Keys.pair;
      const theirs = bytes32(
        Read.text(Read.fields(Read.fields(request.params)["proposer"])["publicKey"]),
      );
      const key = theirs === undefined ? undefined : Keys.agree(own.secret, theirs);
      if (key === undefined) {
        const why = "The app proposed no public key a session can be made with";
        yield* answer(
          code.room,
          request,
          Result.fail(new Messages.Refusal({ code: 7000, message: why })),
        );
        yield* close(code);
        return yield* unsupported(why);
      }
      const { scopedProperties, sessionProperties } = offer;
      // of CAIP-25: the specification does not name them, and the SDK sends and reads them
      const properties = {
        ...(sessionProperties === undefined ? {} : { sessionProperties }),
        ...(scopedProperties === undefined ? {} : { scopedProperties }),
      };
      // Before anything is kept: the store writes them as JSON too.
      if (Messages.request(0, "wc_sessionSettle", properties) === undefined) {
        return yield* new Messages.Refusal({
          message:
            "The properties of this session hold what JSON cannot write, such as a bigint. Write it as text",
        });
      }
      const since = yield* Clock.currentTimeMillis;
      const expiry = Math.floor(since / 1000) + Messages.SESSION_TTL;
      const session = yield* sessions.join({ topic: Keys.topicOf(key), key });
      const yes: Yes = {
        session: session.topic,
        publicKey: own.public,
        params: {
          relay: { protocol: "irn" },
          controller: { publicKey: own.public, metadata },
          namespaces: Namespaces.written(grant),
          expiry,
          ...properties,
        },
      };
      const settled = yield* Effect.gen(function* () {
        // before the session: one that is there with no yes beside its code would be asked for again
        yield* noted(codes.set(code.room.topic, { ...kept, yes }));
        yield* sessions.keep(session, {
          topic: session.topic,
          key,
          relay: yield* relay.id,
          peer: app,
          grants: [grant],
          expiry,
          since,
          applied: {},
        });
        return yield* tell(code.room, request, session, yes);
      }).pipe(
        Effect.tapError((error) => {
          undone(session);
          // The app may have what went out, and nobody said so: it is told that there is no
          // session.
          return error._tag === "RelayError" && error.reason._tag === "Unconfirmed"
            ? sessions.end(session)
            : sessions.forget(session);
        }),
      );
      yield* settled.pipe(
        Effect.catch((error) =>
          // No answer says nothing: the app may sleep, or have closed after it kept the session.
          error === Channel.late || error === Channel.over
            ? Effect.void
            : Effect.andThen(
                Effect.logWarning(`The app refused the session: ${error.message}`),
                Effect.suspend(() => {
                  refused(session);
                  return sessions.forget(session);
                }),
              ),
        ),
        Effect.forkIn(session.scope),
      );
      return seen(session);
    });

    const approving = Effect.fnUntraced(function* (
      code: Open,
      kept: Code,
      request: Messages.Request,
      app: Metadata,
      asked: Namespaces.Asked,
      offer: Offer,
    ) {
      // a machine that slept had no timer say so
      if (kept.expiry <= (yield* seconds)) {
        yield* close(code);
        return yield* ended;
      }
      const grant = agreed(asked, offer);
      if (Result.isFailure(grant)) {
        yield* answer(code.room, request, Result.fail(new Messages.Refusal(grant.failure)));
        yield* close(code);
        return yield* unsupported(grant.failure.message);
      }
      const session = yield* settle(code, kept, request, app, grant.success, offer).pipe(
        Effect.catchTag("Refusal", ({ message }) => Effect.fail(unsupported(message))),
      );
      yield* close(code);
      return session;
    });

    // --- a proposal -----------------------------------------------------------------------------

    /** Shows what an app proposes, or refuses what no wallet of Ethereum can give. */
    const propose = Effect.fnUntraced(function* (
      code: Open,
      kept: Code,
      request: Messages.Request,
    ) {
      const { optionalNamespaces, proposer, requiredNamespaces } = Read.fields(request.params);
      const asked = Namespaces.asked(requiredNamespaces, optionalNamespaces);
      if (Result.isFailure(asked)) {
        yield* Deferred.fail(code.proposed, unsupported(asked.failure.message));
        yield* answer(code.room, request, Result.fail(new Messages.Refusal(asked.failure)));
        return yield* close(code);
      }
      const app = Read.metadata(Read.fields(proposer)["metadata"]);
      const { chains, methods, required } = asked.success;
      /** Why the last offer that was looked at makes no session. */
      let unfit: Namespaces.Problem | undefined;
      /** Whether an answer is on its way: one that could not be sent leaves the proposal open. */
      let taken = false;
      const once = <A, E>(
        work: Effect.Effect<A, E>,
        otherwise: Effect.Effect<A, E>,
      ): Effect.Effect<A, E> =>
        Effect.suspend(() => {
          if (taken || Deferred.isDoneUnsafe(code.over)) return otherwise;
          taken = true;
          // It goes on without whoever asked for it: the person said yes, or no.
          return Effect.flatMap(
            Effect.forkIn(
              Effect.onError(work, () => Effect.sync(() => void (taken = false))),
              scope,
            ),
            Fiber.join,
          );
        });
      const proposal: Proposal = {
        app,
        required: { chainIds: required.chains, methods: required.methods },
        optional: {
          chainIds: chains.filter((id) => !required.chains.includes(id)),
          methods: methods.filter((name) => !required.methods.includes(name)),
        },
        expiresAt: DateTime.makeUnsafe(kept.expiry * 1000),
        preview: Effect.fnUntraced(function* (offer) {
          const now = yield* seconds;
          if (Deferred.isDoneUnsafe(code.over) || kept.expiry <= now) return yield* ended;
          const grant = agreed(asked.success, offer);
          unfit = Option.getOrUndefined(Result.getFailure(grant));
          if (Result.isFailure(grant)) return yield* unsupported(grant.failure.message);
          const expiresAt = DateTime.makeUnsafe((now + Messages.SESSION_TTL) * 1000);
          const { accounts, events, methods } = grant.success;
          return { accounts, methods, events, expiresAt };
        }),
        approve: (offer) =>
          once(approving(code, kept, request, app, asked.success, offer), Effect.fail(ended)),
        reject: once(
          Effect.suspend(() => {
            const no = unfit === undefined ? Messages.rejected : new Messages.Refusal(unfit);
            return Effect.andThen(answer(code.room, request, Result.fail(no)), close(code));
          }),
          Effect.void,
        ),
        over: Deferred.await(code.over),
      };
      yield* waiting.add(proposal);
      yield* Effect.andThen(Deferred.await(code.over), waiting.remove(proposal)).pipe(
        Effect.forkIn(scope),
      );
      yield* Deferred.succeed(code.proposed, undefined);
    });

    /** Listens to a code, until it is used or too old. `again` is how often that is tried. */
    const follow = Effect.fnUntraced(function* (
      code: Open,
      kept: Code,
      listening: <E>(listen: Effect.Effect<void, E>) => Effect.Effect<void, E>,
    ) {
      const { room } = code;
      yield* Effect.sleep(kept.expiry * 1000 - (yield* Clock.currentTimeMillis)).pipe(
        Effect.andThen(close(code)),
        Effect.forkIn(code.scope),
      );
      const receive = (request: Messages.Request): Effect.Effect<void> => {
        const { id, method, params } = request;
        const isAnswerable = typeof id === "string" || Number.isSafeInteger(id);
        switch (method) {
          case "wc_sessionPropose":
            // A code is good for one proposal. Whoever saw it may send another one.
            return Deferred.isDoneUnsafe(code.proposed) || !isAnswerable
              ? Effect.void
              : Effect.suspend(() => {
                  const proposed = { ...kept, proposal: { id, params } };
                  return Effect.andThen(
                    noted(codes.set(room.topic, proposed)),
                    propose(code, proposed, request),
                  );
                });
          case "wc_pairingDelete":
            return close(code);
          case "wc_pairingPing":
            return answer(room, request, Result.succeed(true));
          default:
            // An app that signs in asks it here, and goes on without when it is told no.
            return answer(
              room,
              request,
              Result.fail(
                new Messages.Refusal({
                  code: 10001,
                  message: `Unsupported wc_ method. ${method}`,
                }),
              ),
            );
        }
      };
      if (kept.proposal !== undefined) {
        const { id, params } = kept.proposal;
        yield* propose(code, kept, { _tag: "Request", id, method: "wc_sessionPropose", params });
      }
      yield* listening(channel.listen(room, receive).pipe(Scope.provide(code.scope)));
    });

    const opened = Effect.fnUntraced(function* (room: Channel.Room) {
      const code: Open = {
        room,
        scope: yield* Scope.fork(scope),
        proposed: Deferred.makeUnsafe<void, Failure>(),
        over: Deferred.makeUnsafe<void>(),
      };
      open.set(room.topic, code);
      return code;
    });

    const pair = Effect.fnUntraced(function* (uri: string) {
      if (scope.state._tag === "Closed") return yield* closed;
      const now = yield* seconds;
      const { expiry, key, topic } = yield* Effect.fromResult(Uri.read(uri, now));
      // a code that is read twice is the same one, and ends as the first reading does
      const known = open.get(topic);
      if (known !== undefined) return yield* Deferred.await(known.proposed);
      const code = yield* opened({ topic, key });
      const until = Math.min(expiry, now + Messages.PROPOSAL_TTL);
      const proposing = Effect.timeoutOrElse({
        duration: PROPOSING,
        orElse: () => Effect.fail(silent),
      });
      yield* Effect.gen(function* () {
        // The tab that reads a code has it for as long as it is there: here the code is in use.
        yield* proposing(Scope.provide(alone(lockOf(topic)), code.scope));
        yield* follow(code, { key, relay: yield* relay.id, expiry: until }, identity).pipe(
          Effect.timeoutOrElse({ duration: REACHING, orElse: () => Effect.fail(away) }),
        );
        yield* proposing(Deferred.await(code.proposed));
      }).pipe(
        Effect.tapError((error) => Deferred.fail(code.proposed, error)),
        Effect.onError(() => close(code)),
      );
    });

    // --- the next start -------------------------------------------------------------------------

    const resume = Effect.fnUntraced(function* (topic: string) {
      const holding = yield* Scope.fork(scope);
      yield* Scope.provide(alone(lockOf(topic)), holding);
      const read = yield* codes.get(topic);
      const now = yield* Clock.currentTimeMillis;
      const isGood =
        read !== undefined && read.expiry * 1000 > now && read.relay === (yield* relay.id);
      const yes = read?.yes;
      const made = yes && (yield* sessions.all).find((session) => session.topic === yes.session);
      /** Ends the session of a yes: nobody can say that the app has it. */
      const takeBack = (session: Kept) =>
        Effect.suspend(() => {
          undone(session);
          return sessions.end(session);
        });
      if (!isGood || open.has(topic)) {
        if (!isGood && made !== undefined) yield* takeBack(made);
        yield* Scope.close(holding, Exit.void);
        return isGood || read === undefined ? undefined : yield* codes.remove(topic);
      }
      const room = { topic, key: read.key };
      const { proposal } = read;
      if (proposal !== undefined && yes !== undefined && made !== undefined) {
        // The person said yes, and the wallet was closed before the app had all of it. What the app
        // answers changes nothing: one that has the session already may refuse to have it twice.
        const told = yield* tell(room, proposal, made, yes).pipe(
          Effect.retry({ while: isUnreachable, schedule: pauses }),
          Effect.timeoutOption(read.expiry * 1000 - now),
          Effect.catch(({ message }) => Effect.as(Effect.logWarning(message), Option.none())),
        );
        if (told._tag === "None") yield* takeBack(made);
        yield* codes.remove(topic);
        return yield* Scope.close(holding, Exit.void);
      }
      const code = yield* opened(room);
      yield* Scope.addFinalizer(code.scope, Scope.close(holding, Exit.void));
      yield* follow(code, read, (listen) =>
        Effect.forkIn(Effect.retry(listen, pauses), code.scope).pipe(Effect.asVoid),
      );
    });

    yield* codes.names.pipe(
      Effect.flatMap((topics) =>
        Effect.forEach(
          topics,
          (topic) => Effect.catch(resume(topic), ({ message }) => Effect.logDebug(message)),
          { concurrency: "unbounded", discard: true },
        ),
      ),
      Effect.catch(({ message }) => Effect.logDebug(message)),
      Effect.forkScoped,
    );

    return { pair, proposals: waiting.all };
  });
