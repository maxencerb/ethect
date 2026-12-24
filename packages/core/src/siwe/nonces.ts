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

const lifetimeOf = (lifetime: Duration.Input = LIFETIME) =>
  Duration.toMillis(Duration.fromInputUnsafe(lifetime));

/** Nonces in a map, each with when it is over. */
export const keptIn = (kept: Map<string, number>, lifetime: number): Nonces["Service"] => ({
  keep: (nonce) =>
    Effect.map(Clock.currentTimeMillis, (now) => {
      // They are all kept as long, so the first given is the first over.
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
});

/**
 * Nonces in the memory of the process: for one server, which builds this layer
 * once. A restart forgets them, and a user who was signing in asks for another.
 * Those that are never used go once their time is over.
 */
export const noncesInMemory = (
  options: {
    /** How long a nonce can be used after it was given. Default 10 minutes. */
    readonly lifetime?: Duration.Input;
  } = {},
): Layer.Layer<Nonces> => Layer.sync(Nonces)(() => keptIn(new Map(), lifetimeOf(options.lifetime)));

/** What the store did not do, as the failure of the nonces. */
const unanswered = Effect.mapError(
  (cause: KeyValueStore.KeyValueStoreError) =>
    new SiweNoncesError({
      message: `The store of the nonces did not answer: ${cause.message}`,
      cause,
    }),
);

/**
 * The nonces being taken from each store: whoever asks for one of them comes
 * second. Kept by store, so that two layers built over one agree.
 */
const takingFrom = new WeakMap<object, Set<string>>();

/**
 * Nonces in Effect's `KeyValueStore`: files, a SQL table. A restart keeps them.
 *
 * A `KeyValueStore` reads and removes in two steps, so a nonce is taken once
 * among those who hold the same store: one process, which builds the store and
 * this layer once. Several servers need a `Nonces` of their own, whose `take`
 * is one step.
 *
 * ```text
 * keep    set "siwe-nonce:<nonce>" to when it is over, in milliseconds
 *         at most once per lifetime: reads every nonce, and removes those that are over
 * take    get, then remove
 * ```
 */
export const noncesInKeyValueStore = (
  options: {
    /** How long a nonce can be used after it was given. Default 10 minutes. */
    readonly lifetime?: Duration.Input;
  } = {},
): Layer.Layer<Nonces, never, KeyValueStore.KeyValueStore> =>
  Layer.effect(Nonces)(
    Effect.map(KeyValueStore.KeyValueStore, (shared) => {
      const store = KeyValueStore.prefix(shared, "siwe-nonce:");
      const lifetime = lifetimeOf(options.lifetime);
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

      const taking = takingFrom.get(shared) ?? new Set<string>();
      takingFrom.set(shared, taking);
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
