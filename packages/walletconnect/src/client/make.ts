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
 *
 * What follows the answer of a wallet, until its session is kept, is in `answers.ts`.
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
  Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Channel from "../protocol/channel.ts";
import { unsupported, WalletConnectError } from "../protocol/errors.ts";
import * as Keys from "../protocol/keys.ts";
import { lasting as lastingOf } from "../protocol/lasting.ts";
import * as Messages from "../protocol/messages.ts";
import * as Namespaces from "../protocol/namespaces.ts";
import * as Params from "../protocol/params.ts";
import * as Read from "../protocol/read.ts";
import { seconds } from "../protocol/seconds.ts";
import * as Sessions from "../protocol/sessions.ts";
import * as Uri from "../protocol/uri.ts";
import { RelayError } from "../relay/errors.ts";
import { alone, isHeld } from "../relay/locks.ts";
import { pauses } from "../relay/pauses.ts";
import { Relay } from "../relay/service.ts";
import * as Answers from "./answers.ts";
import type { App } from "./app.ts";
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

/** How long the relay has to take a proposal: the person looks at a page that shows no code yet. */
const PROPOSING = "10 seconds";
/** How long the first list of the sessions waits for what became of a code of an earlier page. */
const CATCHING_UP = "5 seconds";

type Kept = Answers.Kept;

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
  const whole = Math.floor(millis.success / 1000);
  return Effect.succeed(Math.min(Math.max(1, whole), Messages.PROPOSAL_TTL));
};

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
    /** The codes that wait for a wallet, the latest last. */
    const shown = yield* SubscriptionRef.make<ReadonlyArray<Code>>([]);
    /** The sessions that came of the codes of earlier pages, since this one started. */
    const older = yield* SubscriptionRef.make<ReadonlyArray<Kept>>([]);

    /** The sessions as an app sees them: the same object each time it asks. */
    const lives = new WeakMap<Kept, Provider.Live>();

    const receive = (session: Kept, request: Messages.Request): Effect.Effect<void> =>
      Effect.suspend(() => {
        const record = SubscriptionRef.getUnsafe(session.record);
        switch (request.method) {
          case "wc_sessionSettle":
            return record === undefined
              ? answers.settled(session, request)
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
            const grants = Namespaces.read(Params.update(request.params).namespaces);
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
            const { chainId, event: { name = "", data } = {} } = Params.event(request.params);
            if (EVENTS.includes(name)) {
              return sessions.change(session, Record.heard(request.id, name, data, chainId));
            }
            // an event the app asked for, for its own listeners
            if (record?.grants.some(({ events }) => events.includes(name)) === true) {
              lives.get(session)?.emit(name, data);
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
    const answers = Answers.make(channel, store, sessions, seen, scope);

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
      const waiting = yield* Effect.forEach(yield* answers.records.names, answers.records.get);
      return [...kept, ...waiting.filter((code) => code?.givenUp !== true)].flatMap(
        (it) => it?.app ?? [],
      );
    });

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
        const now = yield* seconds;
        const secret = yield* Keys.random;
        const waiting: Answers.Waiting = {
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
        const room = Answers.roomOf(waiting);
        const note = answers.noting(waiting);
        const code = yield* Scope.fork(scope);
        const { answer } = yield* Effect.gen(function* () {
          yield* answers.listen(waiting, note);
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
          yield* alone(answers.records.lockOf(room.topic));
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

        const outcome = yield* Answers.outcomeOf;
        const hidden = SubscriptionRef.update(shown, (all) =>
          all.filter((code) => code !== current),
        );
        const ended = Effect.andThen(hidden, Effect.ignore(answers.records.remove(room.topic)));
        /** Ends the wait with something else than a session of this code, unless it has one. */
        const without = (end: Effect.Effect<boolean>) =>
          Effect.suspend(() =>
            Answers.keptOf(outcome) === undefined ? end : Effect.succeed(false),
          ).pipe(
            Effect.flatMap((first) =>
              first
                ? hidden.pipe(
                    Effect.andThen(note({ givenUp: true })),
                    Effect.andThen(answers.close(waiting)),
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
        yield* answers
          .follow(
            waiting,
            Effect.tap(answer, () => hidden),
            outcome,
            lasts,
          )
          .pipe(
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
      const lock = answers.records.lockOf(topic);
      // the tab that shows the code has it for as long as it is there, and waits for the wallet
      if (yield* isHeld(lock)) yield* known;
      yield* alone(lock);
      const waiting = yield* answers.records.get(topic);
      if (waiting === undefined) return;
      const { proposal } = waiting;
      const isGivenUp = waiting.givenUp === true;
      if (isGivenUp) yield* known;
      const until = waiting.expiry * 1000;
      const now = yield* Clock.currentTimeMillis;
      // The person may have approved in time, and come back after it. The relay keeps the answer.
      const lost = until + (isGivenUp ? 0 : Messages.PROPOSAL_TTL * 1000);
      if (lost > now && waiting.relay === (yield* relay.id)) {
        const room = Answers.roomOf(waiting);
        const outcome = yield* Answers.outcomeOf;
        yield* answers.listen(waiting, answers.noting(waiting)).pipe(
          Effect.tapError(() => known),
          Effect.retry(pauses),
        );
        if (isGivenUp) {
          yield* Deferred.interrupt(outcome.made);
          yield* answers.close(waiting);
        }
        const { wallet } = waiting;
        const answer =
          wallet === undefined
            ? channel.expect(room, proposal, until, Messages.PROPOSAL_TTL)
            : Effect.succeed({ responderPublicKey: wallet });
        const following = answers.follow(waiting, answer, outcome);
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
        const session = Answers.keptOf(outcome);
        if (session !== undefined) {
          yield* SubscriptionRef.update(older, (all) => [...all, session]);
        }
      }
      yield* answers.records.remove(topic);
    }, Effect.scoped);

    /** Done once it is known what became of the codes of earlier pages, or no relay said it. */
    const caughtUp = yield* Deferred.make<void>();
    yield* Effect.addFinalizer(() => Deferred.succeed(caughtUp, undefined));
    yield* answers.records.names.pipe(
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
