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
 *                 no answer in five minutes → `NoAnswer`
 *                 interrupted, or closed by the person → the keys are forgotten. A wallet that had
 *                   approved is told that it is over
 * the wallet      wc_sessionUpdate, wc_sessionEvent: see `record.ts`
 * ```
 */
import {
  Clock,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Result,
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
import * as Messages from "../protocol/messages.ts";
import type { Metadata } from "../protocol/metadata.ts";
import * as Namespaces from "../protocol/namespaces.ts";
import * as Read from "../protocol/read.ts";
import * as Sessions from "../protocol/sessions.ts";
import * as Uri from "../protocol/uri.ts";
import type { RelayError } from "../relay/errors.ts";
import { Relay } from "../relay/service.ts";
import * as Record from "./record.ts";
import type { Code, ConnectOptions, Pairing, Session, WalletConnect } from "./service.ts";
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

type Kept = Sessions.Session<Record.Record>;
type Failure = InstanceType<typeof Signer.Rejected> | WalletConnectError | RelayError;

const unsupported = (message: string) => new WalletConnectError({ reason: "Unsupported", message });

/** The wallet's no to a proposal: the person's, or its own. */
const refusal = ({ code, message }: Messages.Refusal): Failure =>
  code === 4001 || (code !== undefined && code >= 5000 && code <= 5003)
    ? new Signer.Rejected({ message: "The user refused to connect" })
    : unsupported(
        `The wallet refused the connection: ${message === "" ? "it did not say why" : message}`,
      );

export const make = ({
  metadata,
}: {
  readonly metadata: Metadata;
}): Effect.Effect<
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
    const pairing = yield* SubscriptionRef.make<Code | undefined>(undefined);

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
            // An answer to what is already applied: the wallet did not hear the first one.
            if (record.applied["update"] === Number(request.id)) {
              return sessions.reply(session, request, Result.succeed(true));
            }
            const grants = Namespaces.read(params["namespaces"]);
            const why = Record.isLate(record, "update", request.id)
              ? { code: 1003, message: "Invalid update request: a later one was applied." }
              : grants.length === 0
                ? { code: 5103, message: "Unsupported accounts: none is on an eip155 chain." }
                : undefined;
            if (why !== undefined) {
              return sessions.reply(session, request, Result.fail(new Messages.Refusal(why)));
            }
            return Effect.andThen(
              sessions.change(session, Record.updated(request.id, grants)),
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
      changed: (session, before, after) => lives.get(session)?.changed(before, after),
    });

    const seen = (session: Kept): Session => {
      const known = lives.get(session);
      if (known !== undefined) return known.session;
      const { peer } = SubscriptionRef.getUnsafe(session.record)!;
      const live = Provider.make(sessions, session, peer, context);
      lives.set(session, live);
      return live.session;
    };
    const list = Effect.map(sessions.all, (all) =>
      all.flatMap((session) =>
        SubscriptionRef.getUnsafe(session.record) === undefined ? [] : [seen(session)],
      ),
    );

    /** The wallet approved: its message on the topic the two sides now share says what. */
    const settle = Effect.fnUntraced(function* (
      room: Channel.Room,
      asked: ReadonlyArray<number>,
      made: { session?: Kept },
    ) {
      const settled = yield* Deferred.make<Session, Failure>();
      const id = yield* relay.id;
      settling.set(room.topic, (session, request) =>
        Effect.gen(function* () {
          const { controller, expiry, namespaces, scopedProperties, sessionProperties } =
            Read.fields(request.params);
          const now = yield* Clock.currentTimeMillis;
          const grants = Namespaces.read(namespaces);
          const chains = Namespaces.chainsOf(grants);
          const chainId = asked.find((chain) => chains.includes(chain));
          if (chainId === undefined) {
            const error = unsupported(
              `The wallet approved no account on a chain the app asked for: it asked for ${asked.join(", ")}, and got ${chains.length === 0 ? "none" : chains.join(", ")}`,
            );
            const { message } = error;
            yield* sessions.reply(
              session,
              request,
              Result.fail(new Messages.Refusal({ code: 5100, message })),
            );
            return yield* Effect.fail(error);
          }
          const lasts = Math.floor(now / 1000) + Messages.SESSION_TTL;
          yield* sessions.keep(session, {
            topic: room.topic,
            key: room.key,
            relay: id,
            peer: Read.metadata(Read.fields(controller)["metadata"]),
            grants,
            expiry: Read.count(expiry) ?? lasts,
            since: now,
            chainId,
            selected: [],
            properties: Read.fields(sessionProperties),
            scoped: Read.fields(scopedProperties),
            applied: {},
          });
          yield* sessions.reply(session, request, Result.succeed(true));
          return seen(session);
        }).pipe(
          Effect.exit,
          Effect.flatMap((exit) => Deferred.done(settled, exit)),
        ),
      );
      const session = yield* sessions.join(room);
      made.session = session;
      return yield* Effect.timeoutOrElse(Deferred.await(settled), {
        duration: SETTLING,
        orElse: () =>
          Effect.fail(
            new WalletConnectError({
              reason: "NoAnswer",
              message: "The wallet approved, and did not say what: show a new code",
            }),
          ),
      });
    });

    const connect = (
      options: ConnectOptions,
    ): Effect.Effect<Pairing, WalletConnectError | RelayError> =>
      Effect.gen(function* () {
        const chains = options.chains.map(({ id }) => id);
        const key = yield* Keys.random;
        const own = yield* Keys.pair;
        const room: Channel.Room = { topic: Keys.topicOf(key), key };
        const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
        const expiry = now + Messages.PROPOSAL_TTL;
        const code = yield* Scope.fork(scope);
        const { answer } = yield* Effect.gen(function* () {
          yield* channel
            .listen(room, (request) => {
              // Told that the pairing is over, and nothing else is for an app to answer here.
              if (request.method !== "wc_pairingPing") return Effect.void;
              return Effect.ignore(channel.answer(room, request, Result.succeed(true)));
            })
            .pipe(Scope.provide(code));
          const answer = yield* channel.ask(room, "wc_sessionPropose", {
            // Deprecated, and always empty: a wallet says what it can do, and the app reads it.
            requiredNamespaces: {},
            optionalNamespaces: Namespaces.proposed(chains, options.methods ?? METHODS, EVENTS),
            relays: [{ protocol: "irn" }],
            proposer: { publicKey: own.public, metadata },
            expiryTimestamp: expiry,
            pairingTopic: room.topic,
            ...(options.sessionProperties === undefined
              ? {}
              : { sessionProperties: options.sessionProperties }),
            ...(options.scopedProperties === undefined
              ? {}
              : { scopedProperties: options.scopedProperties }),
          });
          return { answer };
        }).pipe(
          Effect.catchTag("Refusal", ({ message }) => Effect.fail(unsupported(message))),
          Effect.onError((cause) => Scope.close(code, Exit.failCause(cause))),
        );

        const closed = yield* Deferred.make<never, Failure>();
        const uri = Uri.write({ topic: room.topic, key, expiry });
        const shown: Code = {
          uri,
          cancel: Effect.asVoid(
            Deferred.fail(
              closed,
              new Signer.Rejected({ message: "The code was closed before a wallet approved" }),
            ),
          ),
        };
        const hidden = SubscriptionRef.update(pairing, (now) => (now === shown ? undefined : now));
        const made: { session?: Kept } = {};
        const topic: { of?: string } = {};
        yield* SubscriptionRef.set(pairing, shown);

        const approved = Effect.gen(function* () {
          const result = yield* answer.pipe(
            Effect.mapError(refusal),
            Effect.timeoutOrElse({
              duration: Messages.PROPOSAL_TTL * 1000,
              orElse: () =>
                Effect.fail(
                  new WalletConnectError({
                    reason: "NoAnswer",
                    message:
                      "No wallet approved in the five minutes this code lasts: show a new one",
                  }),
                ),
            }),
          );
          yield* hidden;
          const theirs = bytes32(Read.text(Read.fields(result)["responderPublicKey"]));
          if (theirs === undefined) {
            return yield* unsupported("The wallet approved without giving its public key");
          }
          const shared = Keys.agree(own.secret, theirs);
          topic.of = Keys.topicOf(shared);
          return yield* settle({ topic: topic.of, key: shared }, chains, made);
        });
        const waiting = yield* Effect.raceFirst(approved, Deferred.await(closed)).pipe(
          Effect.onExit((exit) =>
            Effect.gen(function* () {
              yield* hidden;
              if (topic.of !== undefined) settling.delete(topic.of);
              yield* Scope.close(code, Exit.void);
              // The wallet takes a session that failed here for a good one: it is told.
              if (Exit.isFailure(exit) && made.session !== undefined) {
                yield* Effect.forkIn(sessions.end(made.session), scope);
              }
            }),
          ),
          Effect.forkIn(scope),
        );
        return {
          uri,
          approval: Effect.onInterrupt(Fiber.join(waiting), () => Fiber.interrupt(waiting)),
        };
      });

    return {
      connect,
      sessions: list,
      changes: Stream.mapEffect(sessions.changes, () => list),
      pairing: Stream.changes(SubscriptionRef.changes(pairing)),
    };
  });
