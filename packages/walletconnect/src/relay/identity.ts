/**
 * The identity a client has at its relay: 32 random bytes, drawn once and kept in the store.
 *
 * It is kept beside the sessions, and for as long: Reown's relay gives a topic to two identities
 * and no more, the app's and the wallet's. A client that comes back with another one gets no
 * error, and no message either. So a release that writes it in another way reads this one first, and
 * goes on with it, with a test: the update of a site or of a wallet would disconnect everybody.
 */
import { Effect, Exit, Redacted } from "effect";
import { randomHexUnsafe } from "effect/crypto/SecureRandom";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { bytes32 } from "../protocol/hex.ts";
import { nameIn, shown } from "../protocol/store.ts";
import { hostOf, type Url } from "./address.ts";
import { RelayError } from "./errors.ts";
import { alone } from "./locks.ts";
import * as Token from "./token.ts";

const failed = (cause: KeyValueStore.KeyValueStoreError | string) =>
  new RelayError({
    reason: { _tag: "Storage" },
    message: "The KeyValueStore could not keep the identity this program has at the relay",
    cause: typeof cause === "string" ? cause : shown(cause),
  });

/**
 * What the identity at a relay is kept under: another name for each relay. It is made of the host
 * alone, for a key in the URL may be changed for another one. It is the hash of it, since a store
 * says the name of what it could not keep, and a secret URL is in no failure.
 */
export const nameAt = (url: Url): string => nameIn("walletconnect/relay", hostOf(url));

export interface Identity {
  /** What a token is signed with. */
  readonly seed: Token.Seed;
  /** Who the relay takes this client for. */
  readonly id: string;
}

const identityOf = (bytes: Uint8Array): Identity => {
  const seed = Redacted.make(bytes, { label: "relay seed" });
  return { seed, id: Token.idOf(seed) };
};

/**
 * The identity kept under `name`, drawn the first time it is asked for. Calls that come together
 * wait for the same one: without Web Locks, each would draw its own, and the store keeps the last.
 */
export const make = (
  name: string,
): Effect.Effect<Effect.Effect<Identity, RelayError>, never, KeyValueStore.KeyValueStore> =>
  Effect.flatMap(KeyValueStore.KeyValueStore, (store) => {
    const kept = Effect.map(store.get(name), (text) => bytes32(text ?? ""));
    const drawn = Effect.gen(function* () {
      yield* alone(name);
      // another tab may have drawn it while this one waited
      const other = yield* kept;
      if (other !== undefined) return other;
      yield* store.set(name, randomHexUnsafe(32));
      // read back: under an identity that is not kept, no session would hear anything later
      const bytes = yield* kept;
      return bytes ?? (yield* failed("The store did not give back what was written to it"));
    });
    return Effect.gen(function* () {
      return identityOf((yield* kept) ?? (yield* Effect.scoped(drawn)));
    }).pipe(
      Effect.catchTag("KeyValueStoreError", (cause) => Effect.fail(failed(cause))),
      // A failure is over at once, whatever becomes of the clock: the next call asks the store again.
      Effect.cachedWithTTL((exit) => (Exit.isSuccess(exit) ? "Infinity" : "-Infinity")),
    );
  });
