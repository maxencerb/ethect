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
import type { SiweNoncesError } from "./errors.ts";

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
): Layer.Layer<Nonces> =>
  Layer.sync(Nonces)(() =>
    keptIn(new Map(), Duration.toMillis(Duration.fromInputUnsafe(options.lifetime ?? LIFETIME))),
  );
