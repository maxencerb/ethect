/**
 * What the page keeps of the wallet, from one visit to the next and between two tabs.
 *
 * ```text
 * coinbase/<host of the wallet>   { keys, wallet, accounts, chain, chains, capabilities }, as JSON
 * a request                       reads it first: another tab may have changed it
 * an answer                       reads it again, and is kept only if it still belongs to what is there
 * the store refuses               it is logged, and kept in memory from then on: until the page reloads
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

const written = Schema.fromJsonString(Session);
const encode = Schema.encodeEffect(written);
const decode = Schema.decodeUnknownOption(written);

/** The session of a page the wallet knows nothing of. */
export const none = (chain: number): Session => ({
  accounts: [],
  chain,
  chains: [],
  capabilities: {},
});

/** The node the wallet named for the chain the account is on. */
export const nodeOf = ({ chain, chains }: Session): Redacted.Redacted<string> | undefined =>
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
  /** Whether the store has what this page knows. */
  let stored = true;

  const become = (next: Session) =>
    Effect.sync(() => {
      const before = session;
      session = next;
      changed(before, next);
      return next;
    });

  // Neither the failure nor what was read is logged: a store may repeat what it was given.
  const inMemory = (what: string) =>
    Effect.logWarning(`${what}: the session with the wallet lasts until the page reloads`);

  const read = Effect.suspend(() =>
    stored
      ? store.get(key).pipe(
          Effect.matchEffect({
            onFailure: () => Effect.as(inMemory("The store cannot be read"), session),
            onSuccess: (text) => {
              if (text === undefined) return Effect.succeed(first);
              return Option.match(decode(text), {
                onSome: Effect.succeed,
                onNone: () =>
                  Effect.as(
                    Effect.logWarning("What the store has of the wallet is no session"),
                    first,
                  ),
              });
            },
          }),
          Effect.flatMap((next) =>
            Equal.equals(next, session) ? Effect.succeed(session) : become(next),
          ),
        )
      : Effect.succeed(session),
  );

  const write = Effect.suspend(() => {
    const forgotten = session.keys === undefined && Equal.equals(session, first);
    const written = forgotten
      ? store.remove(key)
      : Effect.flatMap(Effect.orDie(encode(session)), (text) => store.set(key, text));
    return Effect.matchEffect(written, {
      onSuccess: () => Effect.sync(() => void (stored = true)),
      onFailure: () =>
        Effect.andThen(
          Effect.sync(() => void (stored = false)),
          forgotten
            ? Effect.logWarning(
                "The store cannot forget the session with the wallet: it is still there, and the page has it again once it reloads",
              )
            : inMemory("The store cannot be written"),
        ),
    });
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
