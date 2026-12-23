/**
 * Nonces: a server gives one to each sign-in, and takes it back once.
 *
 * ```text
 * Siwe.nonce    16 random bytes as 32 hex digits, kept with `Nonces.keep`
 * Siwe.verify   the last rule: `Nonces.take`, which is `true` once
 * ```
 */
import { Clock, Context, Duration, Effect, Layer } from "effect";
import { randomBytesUnsafe } from "effect/crypto/SecureRandom";
import * as Encoding from "effect/encoding/Hex";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { SiweNoncesError } from "./errors.ts";

/**
 * Where a server keeps the nonces it gave. Your own is a layer of two
 * functions, over what your servers share: a table, Redis.
 */
export class Nonces extends Context.Service<
  Nonces,
  {
    /** Keeps a nonce that was just made, for as long as a sign-in may take. */
    readonly keep: (nonce: string) => Effect.Effect<void, SiweNoncesError>;
    /**
     * Takes a nonce out, and says whether it was there and still in time. It is `true` for one
     * caller only, of all those who ask at once: a store does it in one step, such as
     * `DELETE … RETURNING` or `GETDEL`.
     */
    readonly take: (nonce: string) => Effect.Effect<boolean, SiweNoncesError>;
  }
>()("@ethect/core/Siwe/Nonces") {}

/** A nonce for one sign-in: 32 random characters, kept until it is used or its time is over. */
export const nonce: Effect.Effect<string, SiweNoncesError, Nonces> = Nonces.use((nonces) =>
  Effect.suspend(() => {
    const made = Encoding.encode(randomBytesUnsafe(16));
    return Effect.as(nonces.keep(made), made);
  }),
);

/** How long a nonce is kept: what a user needs to read a prompt and answer it. */
const LIFETIME = Duration.minutes(10);

/** What both layers can be told. */
interface Options {
  /** How long a nonce can be used after it was given. Default 10 minutes. */
  readonly lifetime?: Duration.Input;
}

const lifetimeOf = ({ lifetime = LIFETIME }: Options) =>
  Duration.toMillis(Duration.fromInputUnsafe(lifetime));

/**
 * Nonces in the memory of the process: for one server. A restart forgets them,
 * and a user who was signing in asks for another. Those that are never used go
 * once their time is over.
 */
export const noncesInMemory = (options: Options = {}): Layer.Layer<Nonces> =>
  Layer.sync(Nonces)(() => {
    const lifetime = lifetimeOf(options);
    /** When each nonce is over. They are all kept as long, so the first given is the first over. */
    const kept = new Map<string, number>();
    return {
      keep: (nonce) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          for (const [known, until] of kept) {
            if (now < until) break;
            kept.delete(known);
          }
          kept.set(nonce, now + lifetime);
        }),
      take: (nonce) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          const until = kept.get(nonce);
          kept.delete(nonce);
          return until !== undefined && now < until;
        }),
    };
  });

/** What the store did not do, as the failure of the nonces. */
const unanswered = Effect.mapError(
  (cause: KeyValueStore.KeyValueStoreError) =>
    new SiweNoncesError({
      message: `The store of the nonces did not answer: ${cause.message}`,
      cause,
    }),
);

/**
 * Nonces in Effect's `KeyValueStore`: files, a SQL table. A restart keeps them.
 *
 * A `KeyValueStore` reads and removes in two steps, so a nonce is taken once
 * within one process. Several servers over one store need a `Nonces` of their
 * own, whose `take` is one step.
 *
 * ```text
 * keep    set "siwe-nonce:<nonce>" to when it is over, in milliseconds
 *         at most once per lifetime: reads every nonce, and removes those that are over
 * take    get, then remove
 * ```
 */
export const noncesInKeyValueStore = (
  options: Options = {},
): Layer.Layer<Nonces, never, KeyValueStore.KeyValueStore> =>
  Layer.effect(Nonces)(
    Effect.map(KeyValueStore.KeyValueStore, (shared) => {
      const store = KeyValueStore.prefix(shared, "siwe-nonce:");
      const lifetime = lifetimeOf(options);
      const isOver = (until: string, now: number) => !(now < Number(until));

      /** When the nonces nobody used are looked for next. */
      let next = 0;
      const sweep = Effect.fnUntraced(function* (now: number) {
        if (now < next) return;
        next = now + lifetime;
        for (const nonce of yield* store.keys) {
          const until = yield* store.get(nonce);
          if (until !== undefined && isOver(until, now)) yield* store.remove(nonce);
        }
      });

      /** The nonces being taken: whoever asks for one of them comes second. */
      const taking = new Set<string>();
      const takeAlone = Effect.fnUntraced(function* (nonce: string) {
        const until = yield* store.get(nonce);
        if (until === undefined) return false;
        yield* store.remove(nonce);
        return !isOver(until, yield* Clock.currentTimeMillis);
      });

      return {
        keep: Effect.fnUntraced(function* (nonce) {
          const now = yield* Clock.currentTimeMillis;
          yield* store.set(nonce, String(now + lifetime));
          yield* sweep(now);
        }, unanswered),
        take: (nonce) =>
          Effect.suspend(() => {
            if (taking.has(nonce)) return Effect.succeed(false);
            taking.add(nonce);
            return Effect.ensuring(
              takeAlone(nonce),
              Effect.sync(() => taking.delete(nonce)),
            );
          }).pipe(unanswered),
      };
    }),
  );
