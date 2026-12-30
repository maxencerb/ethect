/**
 * A wallet's side of WalletConnect. The codes it reads are in `pairings.ts`, what apps ask in
 * `requests.ts`, and what a session does here:
 *
 * ```text
 * update        kept, then wc_sessionUpdate → the app. An event tells it which accounts there are,
 *               since the provider of the official SDK says nothing of an update
 * extend        kept, then wc_sessionExtend
 * emit          wc_sessionEvent, for an event the app asked for
 * disconnect    wc_sessionDelete
 *
 * an app that updates a session   refused, 3003: only the wallet decides what is in it. What another
 *                                 tab of this wallet changed is read from the store
 * ```
 */
import {
  DateTime,
  Deferred,
  Effect,
  PubSub,
  Queue,
  Result,
  type Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Address from "@ethect/core/Address";
import * as Channel from "../protocol/channel.ts";
import { unsupported, type WalletConnectError } from "../protocol/errors.ts";
import * as Messages from "../protocol/messages.ts";
import type { Metadata } from "../protocol/metadata.ts";
import * as Namespaces from "../protocol/namespaces.ts";
import * as Params from "../protocol/params.ts";
import { seconds } from "../protocol/seconds.ts";
import * as Sessions from "../protocol/sessions.ts";
import { Relay } from "../relay/service.ts";
import * as Batches from "./batches.ts";
import * as Pairings from "./pairings.ts";
import * as Requests from "./requests.ts";
import { disconnected } from "./codes.ts";
import type { Ended, Session, Wallet } from "./service.ts";

type Kept = Sessions.Session<Sessions.Kept>;

/** All that a session allows, as one grant. */
const grantOf = (grants: ReadonlyArray<Namespaces.Grant>): Namespaces.Grant => ({
  accounts: Namespaces.accountsOf(grants),
  methods: [...new Set(grants.flatMap(({ methods }) => methods))],
  events: [...new Set(grants.flatMap(({ events }) => events))],
});

const addressesOf = (grants: ReadonlyArray<Namespaces.Grant>) => [
  ...new Set(Namespaces.accountsOf(grants).map(({ address }) => address)),
];

export const make = ({
  metadata,
}: {
  readonly metadata: Metadata;
}): Effect.Effect<Wallet["Service"], never, KeyValueStore.KeyValueStore | Relay | Scope.Scope> =>
  Effect.gen(function* () {
    const relay = yield* Relay;
    const store = yield* KeyValueStore.KeyValueStore;
    const channel = yield* Channel.make(relay);
    const batches = Batches.make(store);
    /** The sessions that ended, as they were: what was kept for them goes. */
    const ended = yield* Queue.unbounded<{
      readonly session: Kept;
      readonly last: Sessions.Kept;
    }>();
    /** The same, told to who renders them. */
    const over = yield* PubSub.unbounded<Ended>({ replay: 100 });
    /** What is known of the end of a session. Nothing is told of one that was never made. */
    const ends = new WeakMap<Kept, "App" | "Undone">();

    /** What apps ask. A session that was kept may say something before this is made. */
    const asked = yield* Deferred.make<Requests.Requests>();
    const requested = (tell: (requests: Requests.Requests) => Effect.Effect<void>) =>
      Effect.flatMap(Deferred.await(asked), tell);

    const sessions: Sessions.Sessions<Sessions.Kept> = yield* Sessions.make<Sessions.Kept>({
      channel,
      relay,
      store,
      folder: "walletconnect/wallet/",
      schema: Sessions.Kept,
      farewell: disconnected,
      receive: (session, request) => {
        switch (request.method) {
          case "wc_sessionRequest":
            return requested(({ receive }) => receive(session, request));
          case "wc_sessionUpdate":
            return updated(session, request);
          default:
            return Effect.void;
        }
      },
      answered: (session, id) => requested(({ answered }) => answered(session, id)),
      deleted: (session, { params }) => {
        if (Params.end(params).message !== disconnected.message) ends.set(session, "App");
      },
      changed: (session, last, after) => {
        if (after === undefined) Queue.offerUnsafe(ended, { session, last });
      },
    });

    // --- a session ------------------------------------------------------------------------------

    /**
     * An update that came: another tab of this wallet wrote it to the store before it sent it. One
     * that the store knows nothing of is the app's.
     */
    const updated = Effect.fnUntraced(function* (session: Kept, request: Messages.Request) {
      const there = yield* Effect.orElseSucceed(sessions.stored(session), () => undefined);
      const order = Messages.orderOf(request.id);
      if (
        there !== undefined &&
        (order === undefined || !Sessions.isLate(there, "update", order))
      ) {
        return yield* sessions.reply(session, request, Result.fail(Messages.notYours));
      }
      yield* sessions.adopt(session, "update");
    });

    /**
     * Says a change to the app, which was made here already. Done once the relay has it: the app
     * may sleep, and what it answers changes nothing.
     */
    const change = Effect.fnUntraced(function* (
      session: Kept,
      kind: "update" | "extend",
      params: object,
      to: (now: Sessions.Kept) => Sessions.Kept,
    ) {
      yield* sessions.current(session);
      const id = yield* channel.nextId;
      yield* sessions.change(session, (now) => ({
        ...to(now),
        applied: { ...now.applied, [kind]: id },
      }));
      const method = kind === "update" ? "wc_sessionUpdate" : "wc_sessionExtend";
      const answer = yield* sessions.ask(session, method, params, { id });
      yield* answer.pipe(
        Effect.catch(({ message }) =>
          Effect.logDebug(`The app did not confirm ${method}: ${message}`),
        ),
        Effect.forkIn(session.scope),
      );
    });

    const emit = Effect.fnUntraced(function* (
      session: Kept,
      { chainId, data, name }: Parameters<Session["emit"]>[0],
    ) {
      const { grants } = yield* sessions.current(session);
      if (!Namespaces.tells(grants, chainId, name)) {
        return yield* unsupported(
          `The app did not ask for the event "${name}" on chain ${chainId}, and would not read it`,
        );
      }
      yield* sessions.tell(session, "wc_sessionEvent", {
        event: { name, data },
        chainId: Namespaces.nameOf(chainId),
      });
    });

    const unwritable = <A, E>(work: Effect.Effect<A, E | Messages.Refusal>) =>
      Effect.catchIf(
        work,
        (error): error is Messages.Refusal => error instanceof Messages.Refusal,
        ({ message }) => Effect.fail(unsupported(message)),
      ) as Effect.Effect<A, Exclude<E, Messages.Refusal> | WalletConnectError>;

    /** The sessions as a wallet sees them: the same object each time it asks. */
    const lives = new WeakMap<Kept, Session>();

    const seen = (session: Kept, last?: Sessions.Kept): Session => {
      const known = lives.get(session);
      if (known !== undefined) return known;
      const { peer } = last ?? SubscriptionRef.getUnsafe(session.record)!;
      const live: Session = {
        topic: session.topic,
        app: peer,
        get: Effect.sync(() => {
          const record = SubscriptionRef.getUnsafe(session.record);
          const { accounts, events, methods } = grantOf(record?.grants ?? []);
          const expiresAt = DateTime.makeUnsafe((record?.expiry ?? 0) * 1000);
          return { accounts, methods, events, expiresAt };
        }),
        update: ({ accounts, chains }) =>
          Effect.gen(function* () {
            const { grants } = yield* sessions.current(session);
            const { events, methods } = grantOf(grants);
            const ids = chains.map(({ id }) => id);
            const grant = { accounts: Namespaces.across(ids, accounts), methods, events };
            const [first] = grant.accounts;
            if (first === undefined) {
              return yield* unsupported(
                "A session has one chain and one account at least. To take all of it back, disconnect the session",
              );
            }
            yield* change(session, "update", { namespaces: Namespaces.written(grant) }, (now) => ({
              ...now,
              grants: [grant],
            }));
            const addresses = addressesOf([grant]);
            const isSame = addresses.join() === addressesOf(grants).join();
            if (!isSame && grant.events.includes("accountsChanged")) {
              yield* emit(session, {
                name: "accountsChanged",
                data: addresses.map(Address.checksum),
                chainId: first.chainId,
              });
            }
          }).pipe(unwritable),
        extend: Effect.gen(function* () {
          const expiry = (yield* seconds) + Messages.SESSION_TTL;
          yield* change(session, "extend", { expiry }, (record) => ({ ...record, expiry }));
        }).pipe(unwritable),
        emit: (event) => unwritable(emit(session, event)),
        disconnect: sessions.end(session),
      };
      lives.set(session, live);
      return live;
    };

    const listed = (all: ReadonlyArray<Kept>) =>
      all.flatMap((session) =>
        SubscriptionRef.getUnsafe(session.record) === undefined ? [] : [seen(session)],
      );
    const list = Effect.map(sessions.all, listed);

    // --- what apps ask --------------------------------------------------------------------------

    const requests = yield* Requests.make({ batches, channel, seen, sessions, store });
    yield* Deferred.succeed(asked, requests);
    const { pair, proposals } = yield* Pairings.make({
      channel,
      metadata,
      relay,
      seen,
      sessions,
      store,
      refused: (session) => void ends.set(session, "App"),
      undone: (session) => void ends.set(session, "Undone"),
    });

    /** Forgets the batches of every session that is no longer there. */
    const tidy = sessions.all.pipe(
      // read first: those that are over are gone by then
      Effect.andThen(sessions.topics),
      Effect.flatMap(batches.keep),
      Effect.ignore,
    );
    yield* Effect.gen(function* () {
      yield* tidy;
      while (true) {
        const { last, session } = yield* Queue.take(ended);
        const byTime: Ended["_tag"] = last.expiry <= (yield* seconds) ? "Expired" : "Wallet";
        const how = ends.get(session) ?? byTime;
        if (how !== "Undone") {
          yield* PubSub.publish(over, { _tag: how, session: seen(session, last) });
        }
        yield* requests.ended(session.topic);
        yield* tidy;
      }
    }).pipe(Effect.forkScoped);

    return {
      pair,
      proposals,
      requests: requests.all,
      sessions: list,
      changes: Stream.mapEffect(sessions.changes, () =>
        Effect.catch(list, (error) =>
          Effect.as(Effect.logWarning(error.message, error), listed(sessions.known())),
        ),
      ),
      ended: Stream.fromPubSub(over),
      batches,
    };
  });
