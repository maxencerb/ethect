/**
 * What the page keeps of the wallet, from one visit to the next and between two tabs.
 *
 * ```text
 * coinbase/<host of the wallet>   { v, keys, wallet, accounts, chain, chains, capabilities }, as JSON.
 *                                 One of another version than `v: 1` is as nothing: the user connects
 *                                 again. One without a version is of before there was one, and reads
 * a request                       reads it first: another tab may have changed it
 * an answer                       reads it again, and is kept only if it still belongs to what is there
 * the store refuses               it is logged once, and kept in memory from then on: until the page
 *                                 reloads. Only forgetting it still goes to the store
 * ```
 */
import { Effect, Equal, Option, Redacted, Schema, Semaphore } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Address from "../primitives/Address.ts";

const Secret = Schema.RedactedFromValue(Schema.String);

const Session = Schema.Struct({
  /** The keys of this page. */
  keys: Schema.optionalKey(Schema.Struct({ private: Secret, public: Schema.String })),
  /** The public key of the wallet, which it gave for the keys of this page. */
  wallet: Schema.optionalKey(Schema.String),
  accounts: Schema.Array(Address.wireSchema),
  /** The chain the account is on. */
  chain: Schema.Number,
  /** The chains the wallet named, each with a node. Its URL may hold a key of the wallet's. */
  chains: Schema.Array(Schema.Struct({ id: Schema.Number, url: Secret })),
  /** What the wallet can do, by chain id in hex. `0x0` is every chain. */
  capabilities: Schema.Record(Schema.String, Schema.Unknown),
});
export type Session = typeof Session.Type;

const VERSION = 1;
const Written = Schema.fromJsonString(
  Schema.Struct({ v: Schema.optionalKey(Schema.Literal(VERSION)), ...Session.fields }),
);
const encoded = Schema.encodeEffect(Written);
const encode = (session: Session) => encoded({ v: VERSION, ...session });
const decoded = Schema.decodeUnknownOption(Written);
const decode = (text: string): Option.Option<Session> =>
  Option.map(decoded(text), (record) => {
    const { v: _, ...session } = record;
    return session;
  });

/** The session of a page the wallet knows nothing of. */
export const none = (chain: number): Session => ({
  accounts: [],
  chain,
  chains: [],
  capabilities: {},
});

/** The node the wallet named for a chain. */
export const nodeOf = ({ chains }: Session, chain: number): Redacted.Redacted<string> | undefined =>
  chains.find(({ id }) => id === chain)?.url;

export interface Kept {
  /** The session as this page last knew it. */
  readonly now: () => Session;
  /** The session as the store has it now. */
  readonly read: Effect.Effect<Session>;
  /**
   * Changes what the store has now, and says whether it did: `undefined` leaves it as it is.
   */
  readonly update: (change: (session: Session) => Session | undefined) => Effect.Effect<boolean>;
}

/** `changed` is told of each change, whether this page made it or another tab. */
export const make = Effect.fnUntraced(function* (
  key: string,
  first: Session,
  changed: (before: Session, after: Session) => void,
): Effect.fn.Return<Kept, never, KeyValueStore.KeyValueStore> {
  const store = yield* KeyValueStore.KeyValueStore;
  const alone = Semaphore.makeUnsafe(1).withPermits(1);
  let session = first;
  /** Whether the store refused: what it has may be another session than that of this page. */
  let refused = false;
  /** Whether it was said that what the store has is no session. */
  let said = false;

  const become = (next: Session) =>
    Effect.sync(() => {
      const before = session;
      session = next;
      changed(before, next);
      return next;
    });

  // Neither the failure nor what was read is logged: a store may repeat what it was given.
  const inMemory = (what: string) =>
    Effect.suspend(() => {
      refused = true;
      return Effect.logWarning(`${what}: the session with the wallet lasts until the page reloads`);
    });

  const read = Effect.suspend(() =>
    refused
      ? Effect.succeed(session)
      : store.get(key).pipe(
          Effect.matchEffect({
            onFailure: () => Effect.as(inMemory("The store cannot be read"), session),
            onSuccess: (text) => {
              if (text === undefined) return Effect.succeed(first);
              return Option.match(decode(text), {
                onSome: Effect.succeed,
                onNone: () => {
                  if (said) return Effect.succeed(first);
                  said = true;
                  return Effect.as(
                    Effect.logWarning("What the store has of the wallet is no session"),
                    first,
                  );
                },
              });
            },
          }),
          Effect.flatMap((next) =>
            Equal.equals(next, session) ? Effect.succeed(session) : become(next),
          ),
        ),
  );

  const write = Effect.suspend(() => {
    if (session.keys === undefined && Equal.equals(session, first)) {
      return Effect.catch(store.remove(key), () => {
        refused = true;
        return Effect.logWarning(
          "The store cannot forget the session with the wallet: it is still there, and the page has it again once it reloads",
        );
      });
    }
    if (refused) return Effect.void;
    return Effect.orDie(encode(session)).pipe(
      Effect.flatMap((text) => store.set(key, text)),
      Effect.catch(() => inMemory("The store cannot be written")),
    );
  });

  yield* read;
  return {
    now: () => session,
    read: alone(read),
    update: (change) =>
      alone(
        Effect.flatMap(read, (now) => {
          const next = change(now);
          return next === undefined
            ? Effect.succeed(false)
            : Effect.as(Effect.andThen(become(next), write), true);
        }),
      ),
  };
});
