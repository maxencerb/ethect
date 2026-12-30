/**
 * What an app does with the answer of a wallet to a code: from the yes of the wallet to a session that
 * is kept, or to why there is none. `make.ts` says the whole of it, and makes the codes.
 */
import { Clock, Deferred, Effect, Result, Schema, type Scope, SubscriptionRef } from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import * as Signer from "@ethect/core/Signer";
import * as Channel from "../protocol/channel.ts";
import { unsupported, WalletConnectError } from "../protocol/errors.ts";
import { bytes32 } from "../protocol/hex.ts";
import * as Keys from "../protocol/keys.ts";
import * as Messages from "../protocol/messages.ts";
import * as Namespaces from "../protocol/namespaces.ts";
import * as Params from "../protocol/params.ts";
import * as Read from "../protocol/read.ts";
import { seconds } from "../protocol/seconds.ts";
import type * as Sessions from "../protocol/sessions.ts";
import * as Store from "../protocol/store.ts";
import type { RelayError } from "../relay/errors.ts";
import { pauses } from "../relay/pauses.ts";
import { App } from "./app.ts";
import type * as Record from "./record.ts";
import type { Session } from "./service.ts";

/** How long a wallet that approved has to say what it approved. */
const SETTLING = "1 minute";

/** What a code that waits for a wallet is listened to with. */
const Waiting = Schema.Struct({
  /**
   * The pairing's key, which the code has in it, and the secret this side answers the wallet's
   * with.
   */
  key: Store.Key,
  secret: Store.Key,
  /** The identity at the relay it was made under. */
  relay: Schema.String,
  /** The id of the proposal. */
  proposal: Schema.Int,
  /** Seconds since 1970. */
  expiry: Schema.Int,
  chains: Schema.Array(Schema.Int),
  /** The app it is for, which its session is for as well. */
  app: Schema.optionalKey(App),
  /** The public key of the wallet that approved it, which the relay says once. */
  wallet: Schema.optionalKey(Schema.String),
  /** Nobody wants its answer any more: the wallet is told so. */
  givenUp: Schema.optionalKey(Schema.Literal(true)),
});
export type Waiting = typeof Waiting.Type;
export type Note = (more: Pick<Waiting, "wallet" | "givenUp">) => Effect.Effect<void>;

export type Kept = Sessions.Session<Record.Record>;
type Failure = InstanceType<typeof Signer.Rejected> | WalletConnectError | RelayError;
/** What a code comes to. The person, or the page, may end it before the wallet does. */
export interface Outcome {
  readonly made: Deferred.Deferred<Session, Failure>;
  /** What the wallet that approved the code is spoken to with. */
  session?: Kept;
}

export const outcomeOf = Effect.map(Deferred.make<Session, Failure>(), (made): Outcome => ({
  made,
}));

/** The session of a code, once it is kept. Nothing gives it up with its code any more. */
export const keptOf = ({ session }: Outcome): Kept | undefined =>
  session !== undefined && SubscriptionRef.getUnsafe(session.record) !== undefined
    ? session
    : undefined;

/**
 * What a wallet that approved a code that was given up is answered: its session is refused, and it
 * forgets it.
 */
const gone = new Messages.Refusal({
  code: 7000,
  message: "The app gave up this connection before it was approved",
});

/** What a wallet that read a code is told when the app gives the code up. */
const givenUp = { code: 6000, message: "The app gave up this code" };

/** The wallet's no to a proposal: the person's, or its own. */
const refusal = ({ code, message }: Messages.Refusal): Failure =>
  code === 4001 || (code !== undefined && code >= 5000 && code <= 5003)
    ? new Signer.Rejected({ message: "The user refused to connect" })
    : unsupported(
        `The wallet refused the connection: ${message === "" ? "it did not say why" : message}`,
      );

/** The topic and the key of a code, where its wallet answers. */
export const roomOf = ({ key }: Waiting): Channel.Room => ({ topic: Keys.topicOf(key), key });

export const make = (
  channel: Channel.Channel,
  store: KeyValueStore,
  sessions: Sessions.Sessions<Record.Record>,
  /** The session as the app sees it. */
  seen: (session: Kept, record: Record.Record) => Effect.Effect<Session>,
  scope: Scope.Scope,
) => {
  const records = Store.collection(store, "walletconnect/app/code/", Waiting);
  /** What waits for the wallet to say what it approved, by the topic of the session. */
  const settling = new Map<
    string,
    (session: Kept, request: Messages.Request) => Effect.Effect<void>
  >();

  /** What the wallet approved, kept as a session, or why there is none. */
  const keepSettled = Effect.fnUntraced(function* (
    session: Kept,
    params: unknown,
    { app: picked, chains: asked, relay }: Waiting,
  ) {
    const said = Params.settle(params);
    const since = yield* Clock.currentTimeMillis;
    const now = yield* seconds;
    const grants = Namespaces.read(said.namespaces);
    const chains = Namespaces.chainsOf(grants);
    const chainId = asked.find((chain) => chains.includes(chain));
    if (chainId === undefined) {
      return yield* new Messages.Refusal({
        code: 5100,
        message: `The wallet approved no account on a chain the app asked for: it asked for ${asked.join(", ")}, and got ${chains.length === 0 ? "none" : chains.join(", ")}`,
      });
    }
    const latest = now + Messages.SESSION_TTL;
    const lasts = Math.min(said.expiry ?? latest, latest);
    if (lasts <= now) {
      return yield* new Messages.Refusal({
        code: 1005,
        message: "The wallet approved a session that is over already: its clock may be wrong",
      });
    }
    yield* sessions.keep(session, {
      topic: session.topic,
      key: session.key,
      relay,
      peer: Read.metadata(said.controller?.metadata),
      grants,
      expiry: lasts,
      since,
      chainId,
      selected: [],
      properties: said.sessionProperties ?? {},
      scoped: said.scopedProperties ?? {},
      applied: {},
      ...(picked === undefined ? {} : { app: picked }),
    });
  });

  /** The wallet approved: its message on the topic the two sides now share says what. */
  const settle = Effect.fnUntraced(function* (
    room: Channel.Room,
    waiting: Waiting,
    outcome: Outcome,
  ) {
    const over = yield* Deferred.make<Session, WalletConnectError | Messages.Refusal>();
    settling.set(room.topic, (session, request) =>
      Effect.gen(function* () {
        if (Deferred.isDoneUnsafe(outcome.made)) return yield* gone;
        outcome.session = session;
        yield* keepSettled(session, request.params, waiting);
        yield* sessions.reply(session, request, Result.succeed(true));
        return yield* seen(session, SubscriptionRef.getUnsafe(session.record)!);
      }).pipe(
        Effect.exit,
        Effect.flatMap((exit) => Deferred.done(over, exit)),
      ),
    );
    const session = yield* sessions.join(room);
    const made = yield* Effect.timeoutOrElse(Deferred.await(over), {
      duration: SETTLING,
      orElse: () =>
        Effect.fail(
          new WalletConnectError({
            reason: { _tag: "NoAnswer" },
            message: "The wallet approved, and did not say what: show a new code",
          }),
        ),
    }).pipe(
      // The wallet has the session from the moment it approved, and is told why it is over. Its
      // message is not answered with an error besides: the kit of Reown forgets the session at
      // the error without a word to the wallet, then fails at the end that follows.
      Effect.catch((error) =>
        Effect.gen(function* () {
          const isRefused = error._tag === "Refusal";
          const failure = isRefused ? unsupported(error.message) : error;
          yield* Deferred.fail(outcome.made, failure);
          yield* sessions.end(session, isRefused ? error : undefined);
          return yield* failure;
        }),
      ),
    );
    // given up while it was being kept
    if (!(yield* Deferred.succeed(outcome.made, made))) yield* sessions.end(session);
  });

  /**
   * Waits for the wallet that scans a code, until the code is over. `answer` is what it says to
   * the proposal: a code that was given up is waited for all the same, to tell a wallet that
   * comes.
   */
  const follow = (
    waiting: Waiting,
    answer: Effect.Effect<unknown, Messages.Refusal>,
    outcome: Outcome,
    lasts = Messages.PROPOSAL_TTL,
  ) =>
    Effect.gen(function* () {
      const result = yield* Effect.mapError(answer, (error) =>
        error === Channel.late
          ? new WalletConnectError({
              reason: { _tag: "NoAnswer" },
              message: `No wallet approved in the ${lasts} seconds this code lasts: show a new one`,
            })
          : refusal(error),
      );
      const theirs = bytes32(Params.approval(result).responderPublicKey ?? "");
      const key = theirs === undefined ? undefined : Keys.agree(waiting.secret, theirs);
      if (key === undefined) {
        return yield* unsupported("The wallet approved without giving a public key to agree on");
      }
      const room: Channel.Room = { topic: Keys.topicOf(key), key };
      // It was kept before the page was closed, and is listened to as any other. The store says so:
      // a slow one may not have been read yet, and the session would be ended for its code.
      const kept = yield* Effect.orElseSucceed(sessions.all, sessions.known);
      if (kept.some(({ topic }) => topic === room.topic)) return;
      yield* settle(room, waiting, outcome).pipe(
        // The wallet takes a session that failed here for a good one: it is told.
        Effect.tapErrorTag("RelayError", (error) =>
          Effect.andThen(Deferred.fail(outcome.made, error), sessions.leave(room)),
        ),
        Effect.ensuring(Effect.sync(() => settling.delete(room.topic))),
      );
    }).pipe(
      Effect.catch((error) =>
        Effect.andThen(Effect.logDebug(error.message), Deferred.fail(outcome.made, error)),
      ),
    );

  /**
   * Listens where the wallet answers a code, until the scope closes. That it approved is written
   * before the relay forgets it: a page that is closed right then goes on with it.
   */
  const listen = (waiting: Waiting, note: Note) => {
    const room = roomOf(waiting);
    return channel.listen(
      room,
      (request) => {
        // Told that the pairing is over, and nothing else is for an app to answer here.
        if (request.method !== "wc_pairingPing") return Effect.void;
        return Effect.ignore(channel.answer(room, request, Result.succeed(true)));
      },
      {
        expected: waiting.proposal,
        noted: (answer) => note({ wallet: Params.approval(answer).responderPublicKey ?? "" }),
      },
    );
  };

  /**
   * Tells a wallet that read the code that it is over: what it shows is a question nobody waits
   * for the answer of. It is told once the relay can be reached, and the page waits for none of it.
   */
  const close = (waiting: Waiting) =>
    channel
      .tell(roomOf(waiting), "wc_pairingDelete", givenUp)
      .pipe(
        Effect.retry(pauses),
        Effect.timeoutOption(Messages.PROPOSAL_TTL * 1000),
        Effect.ignore,
        Effect.forkIn(scope),
      );

  /** A code that is not in the store is lost to the next start, and good here all the same. */
  const keep = (waiting: Waiting) =>
    Effect.catch(records.set(roomOf(waiting).topic, waiting), ({ message }) =>
      Effect.logWarning(message),
    );

  /** Writes a code again, with what is known of it since. */
  const noting = (waiting: Waiting): Note => {
    let known = waiting;
    return (more) => Effect.suspend(() => keep((known = { ...known, ...more })));
  };

  return {
    records,
    /** The wallet says what it approved, on a session that is not kept yet. */
    settled: (session: Kept, request: Messages.Request): Effect.Effect<void> =>
      settling.get(session.topic)?.(session, request) ?? Effect.void,
    listen,
    close,
    noting,
    follow,
  };
};
