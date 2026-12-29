/**
 * An app's side of WalletConnect.
 *
 * ```text
 * connect         a pairing key and a key pair are drawn, and the pairing's topic listened to
 *                 wc_sessionPropose → the pairing's topic. The code holds the pairing key
 * approval        the answer has the wallet's public key: the two sides now share a key, and a topic
 *                 wc_sessionSettle ← the session's topic: what the wallet approved
 *                   it is kept, then answered. The session starts
 *                   no account on a chain that was asked: refused, and `Unsupported`
 *                 the wallet refuses → `SignerRejected`
 *                 no answer before its `timeout` → `NoAnswer`
 * given up        what waited for the wallet is interrupted, or the person closed the code, which
 *                 interrupts it. The code is still listened to until its time is over: a
 *                 wallet that approves it is told that nobody is there. It is kept as given up for
 *                 as long, so that the next start tells the wallet when this one ends before it did
 *                 A session that is kept already is not given up with it: it is one of `sessions`
 * the next start  a code of a page that was closed goes on: on a phone, the browser closes the page
 *                 while the person is in the wallet
 * sessions        the first time, waits until the relay said whether a wallet approved such a code,
 *                 5 seconds at most. With no such code, or in another tab, it waits for nothing
 * later           a wallet approves such a code after that: an `approval` that waits on this page
 *                 gives that session, and its own code is given up
 * the wallet      wc_sessionUpdate, wc_sessionEvent: see `record.ts`
 * ```
 */
import {
  Array as Arr,
  Clock,
  Deferred,
  type Duration,
  Effect,
  Exit,
  Option,
  Result,
  Schema,
  Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Signer from "@ethect/core/Signer";
import * as Channel from "../protocol/channel.ts";
import { WalletConnectError } from "../protocol/errors.ts";
import { bytes32 } from "../protocol/hex.ts";
import * as Keys from "../protocol/keys.ts";
import { lasting as lastingOf } from "../protocol/lasting.ts";
import * as Messages from "../protocol/messages.ts";
import * as Namespaces from "../protocol/namespaces.ts";
import * as Read from "../protocol/read.ts";
import * as Sessions from "../protocol/sessions.ts";
import * as Store from "../protocol/store.ts";
import * as Uri from "../protocol/uri.ts";
import { RelayError } from "../relay/errors.ts";
import { alone, isHeld } from "../relay/locks.ts";
import { pauses } from "../relay/pauses.ts";
import { Relay } from "../relay/service.ts";
import { App } from "./app.ts";
import * as Record from "./record.ts";
import type { Code, ConnectOptions, Options, Pairing, Session, WalletConnect } from "./service.ts";
import * as Provider from "./session.ts";

/** What `Signer.wallet` and `Connection` send to a wallet. */
const METHODS: ReadonlyArray<string> = [
  "eth_accounts",
  "eth_requestAccounts",
  "eth_sendTransaction",
  "eth_signTransaction",
  "eth_signTypedData_v4",
  "personal_sign",
  "wallet_addEthereumChain",
  "wallet_getCallsStatus",
  "wallet_getCapabilities",
  "wallet_sendCalls",
  "wallet_showCallsStatus",
  "wallet_switchEthereumChain",
  "wallet_watchAsset",
];

const EVENTS: ReadonlyArray<string> = ["chainChanged", "accountsChanged"];

/** How long a wallet that approved has to say what it approved. */
const SETTLING = "1 minute";
/** How long the relay has to take a proposal: the person looks at a page that shows no code yet. */
const PROPOSING = "10 seconds";
/** How long the first list of the sessions waits for what became of a code of an earlier page. */
const CATCHING_UP = "5 seconds";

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
/**
 * How long a code is good for, in seconds: one at least, and no longer than the relay keeps its
 * proposal. A `timeout` may come from a configuration, as anything.
 */
const lasting = (timeout: Duration.Input): Effect.Effect<number, WalletConnectError> => {
  const millis = lastingOf("timeout", timeout, "2 minutes");
  if (Result.isFailure(millis)) {
    return Effect.fail(
      new WalletConnectError({
        reason: { _tag: "InvalidOption" },
        message: `${millis.failure}: no code was made`,
      }),
    );
  }
  const seconds = Math.floor(millis.success / 1000);
  return Effect.succeed(Math.min(Math.max(1, seconds), Messages.PROPOSAL_TTL));
};

type Waiting = typeof Waiting.Type;
type Note = (more: Pick<Waiting, "wallet" | "givenUp">) => Effect.Effect<void>;

/** The public key in what a wallet answers a proposal it approves. */
const walletOf = (answer: unknown) => Read.text(Read.fields(answer)["responderPublicKey"]);

type Kept = Sessions.Session<Record.Record>;
type Failure = InstanceType<typeof Signer.Rejected> | WalletConnectError | RelayError;
/** What a code comes to. The person, or the page, may end it before the wallet does. */
interface Outcome {
  readonly made: Deferred.Deferred<Session, Failure>;
  /** What the wallet that approved the code is spoken to with. */
  session?: Kept;
}

const outcomeOf = Effect.map(Deferred.make<Session, Failure>(), (made): Outcome => ({ made }));

/** The session of a code, once it is kept. Nothing gives it up with its code any more. */
const keptOf = ({ session }: Outcome): Kept | undefined =>
  session !== undefined && SubscriptionRef.getUnsafe(session.record) !== undefined
    ? session
    : undefined;

const unsupported = (message: string) =>
  new WalletConnectError({ reason: { _tag: "Unsupported" }, message });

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

export const make = (
  app: Omit<Options, "chains">,
  all: WalletConnect["Service"]["chains"],
): Effect.Effect<
  WalletConnect["Service"],
  never,
  KeyValueStore.KeyValueStore | Relay | Scope.Scope
> =>
  Effect.gen(function* () {
    const relay = yield* Relay;
    const store = yield* KeyValueStore.KeyValueStore;
    const scope = yield* Effect.scope;
    const context = yield* Effect.context<never>();
    const channel = yield* Channel.make(relay);
    const codes = Store.collection(store, "walletconnect/app/code/", Waiting);
    /** The codes that wait for a wallet, the latest last. */
    const shown = yield* SubscriptionRef.make<ReadonlyArray<Code>>([]);
    /** The sessions that came of the codes of earlier pages, since this one started. */
    const older = yield* SubscriptionRef.make<ReadonlyArray<Kept>>([]);

    /** What waits for the wallet to say what it approved, by the topic of the session. */
    const settling = new Map<
      string,
      (session: Kept, request: Messages.Request) => Effect.Effect<void>
    >();
    /** The sessions as an app sees them: the same object each time it asks. */
    const lives = new WeakMap<Kept, Provider.Live>();

    const receive = (session: Kept, request: Messages.Request): Effect.Effect<void> =>
      Effect.suspend(() => {
        const record = SubscriptionRef.getUnsafe(session.record);
        const params = Read.fields(request.params);
        switch (request.method) {
          case "wc_sessionSettle":
            return record === undefined
              ? (settling.get(session.topic)?.(session, request) ?? Effect.void)
              : sessions.reply(session, request, Result.succeed(true));
          case "wc_sessionUpdate": {
            if (record === undefined) return Effect.void;
            const order = Messages.orderOf(request.id);
            if (order === undefined) {
              return sessions.reply(session, request, Result.fail(Messages.unordered.update));
            }
            // An answer to what is already applied: the wallet did not hear the first one.
            if (record.applied["update"] === order) {
              return sessions.reply(session, request, Result.succeed(true));
            }
            const grants = Namespaces.read(params["namespaces"]);
            const why = Sessions.isLate(record, "update", order)
              ? { code: 1003, message: "Invalid update request: a later one was applied." }
              : grants.length === 0
                ? { code: 5103, message: "Unsupported accounts: none is on an eip155 chain." }
                : undefined;
            if (why !== undefined) {
              return sessions.reply(session, request, Result.fail(new Messages.Refusal(why)));
            }
            return Effect.andThen(
              sessions.change(session, Record.updated(order, grants)),
              sessions.reply(session, request, Result.succeed(true)),
            );
          }
          case "wc_sessionEvent": {
            const { name, data } = Read.fields(params["event"]);
            const event = Read.text(name);
            if (EVENTS.includes(event)) {
              return sessions.change(
                session,
                Record.heard(request.id, event, data, params["chainId"]),
              );
            }
            // an event the app asked for, for its own listeners
            if (record?.grants.some(({ events }) => events.includes(event)) === true) {
              lives.get(session)?.emit(event, data);
            }
            return Effect.void;
          }
          default:
            // A session goes on when one side does not know a method of the other.
            return Effect.void;
        }
      });

    const sessions: Sessions.Sessions<Record.Record> = yield* Sessions.make<Record.Record>({
      channel,
      relay,
      store,
      folder: "walletconnect/app/",
      schema: Record.Record,
      receive,
      joined: Record.joined,
      changed: (session, before, after) => lives.get(session)?.changed(before, after),
    });

    const seen = (session: Kept, record: Record.Record): Effect.Effect<Session> => {
      const known = lives.get(session);
      if (known !== undefined) return Effect.succeed(known.session);
      return Effect.map(Provider.make(sessions, session, record, context), (made) => {
        // another fiber may have made it meanwhile
        const live = lives.get(session) ?? made;
        lives.set(session, live);
        return live.session;
      });
    };
    const listed = (all: ReadonlyArray<Kept>) =>
      Effect.forEach(
        all.flatMap((session) => {
          const record = SubscriptionRef.getUnsafe(session.record);
          return record === undefined ? [] : [[session, record] as const];
        }),
        ([session, record]) => seen(session, record),
      );
    const list = Effect.flatMap(sessions.all, listed);
    /** The apps of the sessions and of the codes that are kept. Nobody waits for one given up. */
    const withApp = Effect.gen(function* () {
      const kept = Arr.map(yield* sessions.all, ({ record }) => SubscriptionRef.getUnsafe(record));
      const waiting = yield* Effect.forEach(yield* codes.names, codes.get);
      return [...kept, ...waiting.filter((code) => code?.givenUp !== true)].flatMap(
        (it) => it?.app ?? [],
      );
    });

    // --- the wallet's answer to a code --------------------------------------------------------

    /** What the wallet approved, kept as a session, or why there is none. */
    const settled = Effect.fnUntraced(function* (
      session: Kept,
      params: unknown,
      { app: picked, chains: asked, relay }: Waiting,
    ) {
      const { controller, expiry, namespaces, scopedProperties, sessionProperties } =
        Read.fields(params);
      const since = yield* Clock.currentTimeMillis;
      const now = Math.floor(since / 1000);
      const grants = Namespaces.read(namespaces);
      const chains = Namespaces.chainsOf(grants);
      const chainId = asked.find((chain) => chains.includes(chain));
      if (chainId === undefined) {
        return yield* new Messages.Refusal({
          code: 5100,
          message: `The wallet approved no account on a chain the app asked for: it asked for ${asked.join(", ")}, and got ${chains.length === 0 ? "none" : chains.join(", ")}`,
        });
      }
      const latest = now + Messages.SESSION_TTL;
      const lasts = Math.min(Read.count(expiry) ?? latest, latest);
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
        peer: Read.metadata(Read.fields(controller)["metadata"]),
        grants,
        expiry: lasts,
        since,
        chainId,
        selected: [],
        properties: Read.fields(sessionProperties),
        scoped: Read.fields(scopedProperties),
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
          yield* settled(session, request.params, waiting);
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
      seconds = Messages.PROPOSAL_TTL,
    ) =>
      Effect.gen(function* () {
        const result = yield* Effect.mapError(answer, (error) =>
          error === Channel.late
            ? new WalletConnectError({
                reason: { _tag: "NoAnswer" },
                message: `No wallet approved in the ${seconds} seconds this code lasts: show a new one`,
              })
            : refusal(error),
        );
        const theirs = bytes32(walletOf(result));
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

    const pairedAt = ({ key }: Waiting): Channel.Room => ({ topic: Keys.topicOf(key), key });

    /**
     * Listens where the wallet answers a code, until the scope closes. That it approved is written
     * before the relay forgets it: a page that is closed right then goes on with it.
     */
    const listen = (waiting: Waiting, note: Note) => {
      const room = pairedAt(waiting);
      return channel.listen(
        room,
        (request) => {
          // Told that the pairing is over, and nothing else is for an app to answer here.
          if (request.method !== "wc_pairingPing") return Effect.void;
          return Effect.ignore(channel.answer(room, request, Result.succeed(true)));
        },
        { expected: waiting.proposal, noted: (answer) => note({ wallet: walletOf(answer) }) },
      );
    };

    /**
     * Tells a wallet that read the code that it is over: what it shows is a question nobody waits
     * for the answer of. It is told once the relay can be reached, and the page waits for none of it.
     */
    const close = (waiting: Waiting) =>
      channel
        .tell(pairedAt(waiting), "wc_pairingDelete", givenUp)
        .pipe(
          Effect.retry(pauses),
          Effect.timeoutOption(Messages.PROPOSAL_TTL * 1000),
          Effect.ignore,
          Effect.forkIn(scope),
        );

    /** A code that is not in the store is lost to the next start, and good here all the same. */
    const keep = (waiting: Waiting) =>
      Effect.catch(codes.set(pairedAt(waiting).topic, waiting), ({ message }) =>
        Effect.logWarning(message),
      );

    /** Writes a code again, with what is known of it since. */
    const noting = (waiting: Waiting): Note => {
      let known = waiting;
      return (more) => Effect.suspend(() => keep((known = { ...known, ...more })));
    };

    // --- a code -------------------------------------------------------------------------------

    const connect = (
      options: ConnectOptions = {},
    ): Effect.Effect<Pairing, WalletConnectError | RelayError> =>
      Effect.gen(function* () {
        if (scope.state._tag === "Closed") return yield* Sessions.closed;
        const before = SubscriptionRef.getUnsafe(older).length;
        const {
          app: picked,
          chains = all,
          methods = app.methods ?? METHODS,
          sessionProperties = app.sessionProperties,
          scopedProperties = app.scopedProperties,
          timeout = app.timeout ?? { seconds: Messages.PROPOSAL_TTL },
        } = options;
        const lasts = yield* lasting(timeout);
        if (chains.length === 0) {
          return yield* new WalletConnectError({
            reason: { _tag: "InvalidOption" },
            message:
              "There is no chain to ask a wallet for, and no code was made. Give one to Transport.chains, or in `chains`",
          });
        }
        const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
        const secret = yield* Keys.random;
        const waiting: Waiting = {
          key: yield* Keys.random,
          secret,
          relay: yield* relay.id,
          proposal: yield* channel.nextId,
          expiry: now + lasts,
          chains: chains.map(({ id }) => id),
          // as JSON has it: a key that is `undefined` cannot be written
          ...(picked === undefined ? {} : { app: Read.json(JSON.stringify(picked)) as App }),
        };
        const { key, expiry } = waiting;
        const room = pairedAt(waiting);
        const note = noting(waiting);
        const code = yield* Scope.fork(scope);
        const { answer } = yield* Effect.gen(function* () {
          yield* listen(waiting, note);
          const answer = yield* channel.ask(
            room,
            "wc_sessionPropose",
            {
              // Deprecated, and always empty: a wallet says what it can do, and the app reads it.
              requiredNamespaces: {},
              optionalNamespaces: Namespaces.proposed(waiting.chains, methods, EVENTS),
              relays: [{ protocol: "irn" }],
              proposer: { publicKey: Keys.pairOf(secret).public, metadata: app.metadata },
              expiryTimestamp: expiry,
              pairingTopic: room.topic,
              ...(sessionProperties === undefined ? {} : { sessionProperties }),
              ...(scopedProperties === undefined ? {} : { scopedProperties }),
            },
            { id: waiting.proposal, until: expiry * 1000 },
          );
          // Before the code is shown: from then on a wallet may answer, and this page be closed.
          yield* alone(codes.lockOf(room.topic));
          yield* note({});
          return { answer };
        }).pipe(
          Scope.provide(code),
          Effect.timeoutOrElse({
            duration: PROPOSING,
            orElse: () =>
              Effect.fail(
                new RelayError({
                  reason: { _tag: "Unreachable" },
                  message:
                    "The relay did not take the proposal in 10 seconds: no code can be shown. The network may be away",
                }),
              ),
          }),
          Effect.catchTag("Refusal", ({ message }) => Effect.fail(unsupported(message))),
          Effect.onError((cause) => Scope.close(code, Exit.failCause(cause))),
        );

        const outcome = yield* outcomeOf;
        const hidden = SubscriptionRef.update(shown, (all) =>
          all.filter((code) => code !== current),
        );
        const ended = Effect.andThen(hidden, Effect.ignore(codes.remove(room.topic)));
        /** Ends the wait with something else than a session of this code, unless it has one. */
        const without = (end: Effect.Effect<boolean>) =>
          Effect.suspend(() => (keptOf(outcome) === undefined ? end : Effect.succeed(false))).pipe(
            Effect.flatMap((first) =>
              first
                ? hidden.pipe(
                    Effect.andThen(note({ givenUp: true })),
                    Effect.andThen(close(waiting)),
                  )
                : Effect.void,
            ),
          );
        const giveUp = without(Deferred.interrupt(outcome.made));
        const uri = Uri.write({ topic: room.topic, key, expiry });
        const current: Code = {
          uri,
          cancel: giveUp,
          ...(picked === undefined ? {} : { app: picked }),
        };
        yield* SubscriptionRef.update(shown, (all) => [...all, current]);
        // its time is over, though the relay may still be asked for an answer that came before. It
        // counts from before the relay had the proposal, which may have taken it a while
        const left = expiry * 1000 - (yield* Clock.currentTimeMillis);
        yield* Effect.sleep(Math.max(0, left)).pipe(Effect.andThen(hidden), Effect.forkIn(code));
        /**
         * The person approved the code of an earlier page: this one goes on with that session. One
         * that was made for another app is no answer to this code.
         */
        const goOn = Effect.fnUntraced(function* (session: Kept) {
          const record = SubscriptionRef.getUnsafe(session.record);
          if (record === undefined || Deferred.isDoneUnsafe(outcome.made)) return;
          if (record.app?.id !== picked?.id) return;
          const approved = Namespaces.chainsOf(record.grants);
          const chainId = waiting.chains.find((chain) => approved.includes(chain));
          if (chainId === undefined) return;
          // it starts on the first chain asked for here, as one of this code would
          if (chainId !== record.chainId) {
            yield* sessions.change(session, Record.movedTo(chainId));
          }
          yield* without(Deferred.succeed(outcome.made, yield* seen(session, record)));
        });
        yield* SubscriptionRef.changes(older).pipe(
          Stream.runForEach((all) => Effect.forEach(all.slice(before), goOn)),
          Effect.forkIn(code),
        );
        yield* follow(
          waiting,
          Effect.tap(answer, () => hidden),
          outcome,
          lasts,
        ).pipe(
          Effect.onExit((exit) =>
            Exit.isSuccess(exit)
              ? ended
              : // The layer is closed: the next start goes on with the code, and nobody waits here.
                Effect.andThen(Deferred.fail(outcome.made, Sessions.closed), hidden),
          ),
          Effect.ensuring(Scope.close(code, Exit.void)),
          Effect.forkIn(scope),
        );
        // Several may wait for it. The code is given up once the last one of them is gone.
        const approval = yield* Effect.cached(
          Effect.onInterrupt(Deferred.await(outcome.made), () => giveUp),
        );
        return { uri, approval };
      });

    /**
     * A code of a page that is closed. Its session is one of `sessions`, and of `older` for who waits
     * here, or there is none when the page gave the code up. `known` is run once it is known whether
     * a wallet approved it so far.
     */
    const resume = Effect.fnUntraced(function* (topic: string, known: Effect.Effect<unknown>) {
      const lock = codes.lockOf(topic);
      // the tab that shows the code has it for as long as it is there, and waits for the wallet
      if (yield* isHeld(lock)) yield* known;
      yield* alone(lock);
      const waiting = yield* codes.get(topic);
      if (waiting === undefined) return;
      const { proposal } = waiting;
      const isGivenUp = waiting.givenUp === true;
      if (isGivenUp) yield* known;
      const until = waiting.expiry * 1000;
      const now = yield* Clock.currentTimeMillis;
      // The person may have approved in time, and come back after it. The relay keeps the answer.
      const lost = until + (isGivenUp ? 0 : Messages.PROPOSAL_TTL * 1000);
      if (lost > now && waiting.relay === (yield* relay.id)) {
        const room = pairedAt(waiting);
        const outcome = yield* outcomeOf;
        yield* listen(waiting, noting(waiting)).pipe(
          Effect.tapError(() => known),
          Effect.retry(pauses),
        );
        if (isGivenUp) {
          yield* Deferred.interrupt(outcome.made);
          yield* close(waiting);
        }
        const { wallet } = waiting;
        const answer =
          wallet === undefined
            ? channel.expect(room, proposal, until, Messages.PROPOSAL_TTL)
            : Effect.succeed({ responderPublicKey: wallet });
        const following = follow(waiting, answer, outcome);
        // No wallet approved so far. When the code is over, none will any more. What the relay does
        // not say is waited for, and keeps nobody waiting.
        const nothing = channel.catchUp(room, proposal).pipe(
          Effect.flatMap((isAnswered) =>
            isAnswered
              ? Effect.never
              : Effect.andThen(known, until > now ? Effect.never : Effect.void),
          ),
          Effect.catch(() => Effect.andThen(known, Effect.never)),
        );
        yield* isGivenUp || wallet !== undefined ? following : Effect.raceFirst(following, nothing);
        const session = keptOf(outcome);
        if (session !== undefined) {
          yield* SubscriptionRef.update(older, (all) => [...all, session]);
        }
      }
      yield* codes.remove(topic);
    }, Effect.scoped);

    /** Done once it is known what became of the codes of earlier pages, or no relay said it. */
    const caughtUp = yield* Deferred.make<void>();
    yield* Effect.addFinalizer(() => Deferred.succeed(caughtUp, undefined));
    yield* codes.names.pipe(
      Effect.flatMap((topics) =>
        Effect.forEach(
          topics,
          (topic) =>
            Effect.gen(function* () {
              const one = yield* Deferred.make<void>();
              const known = Deferred.succeed(one, undefined);
              yield* resume(topic, known).pipe(
                Effect.catch(({ message }) => Effect.logDebug(message)),
                Effect.ensuring(known),
                Effect.forkIn(scope),
              );
              yield* Effect.timeoutOption(Deferred.await(one), CATCHING_UP);
            }),
          { concurrency: "unbounded", discard: true },
        ),
      ),
      Effect.catch(({ message }) => Effect.logDebug(message)),
      Effect.andThen(Deferred.succeed(caughtUp, undefined)),
      Effect.forkScoped,
    );

    return {
      chains: all,
      connect,
      sessions: Effect.andThen(Deferred.await(caughtUp), list),
      changes: Stream.mapEffect(sessions.changes, () =>
        Effect.catch(list, (error) =>
          Effect.andThen(Effect.logWarning(error.message, error), listed(sessions.known())),
        ),
      ),
      code: SubscriptionRef.changes(shown).pipe(
        Stream.map((codes) => Option.fromUndefinedOr(codes.at(-1))),
        Stream.changes,
      ),
      codes: SubscriptionRef.changes(shown),
      picked: withApp,
    };
  });
