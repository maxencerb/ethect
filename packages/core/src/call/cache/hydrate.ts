/**
 * The cache a server sent, taken by a browser: `Call.hydrate`. Shipped only by a program that
 * imports it: the read path calls what it puts on the registry, without knowing what it is.
 *
 * ```text
 * given     the entries merged by key, the later winning; none read
 * a lookup  of a memory that is sent, before the store: the entry under its key taken out,
 *           served when it has time left and its bytes decode, else dropped; dropped by a
 *           fresh read
 * kept      for the time it had left, not the rule's
 * ```
 */
import { Clock, Duration, Effect, Result } from "effect";
import type * as Hex from "../../primitives/Hex.ts";
import { Caching, type Dehydrated, type Hydrated } from "./configuration.ts";

/** An answer as it travels: bytes as hex. */
const hex = /^0x(?:[0-9a-fA-F]{2})*$/;

/**
 * What was hydrated into one registry, and how a lookup takes an entry: out of it, whatever
 * follows. A fresh read drops it. Else it is served when it has time left on the clock of the
 * lookup's fiber and its bytes decode with the function read; it is dropped otherwise, and the
 * lookup goes on. Served, its time left is set in the step that ends the lookup: Effect calls
 * `timeToLive` from the lookup's own end, and not for a lookup interrupted, so nothing waits
 * between the two.
 */
const taking = (): Hydrated => {
  const entries = new Map<string, unknown>();
  return {
    entries,
    take: (memory, pending, decode, fiber) => {
      // a memory that is not shared by chain, or stands alone, never looks
      if (memory.chainId === undefined) return undefined;
      // a time left by a lookup interrupted before its end is no one's
      memory.left = undefined;
      const where = `${memory.chainId}:${pending.key}`;
      const entry = entries.get(where) as { readonly answer?: unknown; readonly until?: unknown };
      if (entry === undefined) return undefined;
      entries.delete(where);
      if (pending.fresh || typeof entry !== "object" || entry === null) return undefined;
      const { answer, until } = entry;
      if (typeof answer !== "string" || !hex.test(answer)) return undefined;
      const now = fiber.getRef(Clock.Clock).currentTimeMillisUnsafe();
      if (until !== undefined && !(typeof until === "number" && until > now)) return undefined;
      const decoded = decode(answer as Hex.Hex);
      if (Result.isFailure(decoded)) return undefined;
      return Effect.sync(() => {
        memory.left = until === undefined ? Duration.infinity : Duration.millis(until - now);
        return decoded.success;
      });
    },
  };
};

/**
 * Takes what a server sent, `Call.dehydrate`'s or `Call.recorded`'s, into the memories of the
 * program: a read whose key is in it is answered from it, with no request, until the end it
 * carries. Run it before the first read, under the same `Call.caching` as the reads, or under
 * none. Run again, it merges: the later entry of a key wins.
 *
 * It cannot fail, and checks nothing when it is given. An entry is taken once, by the first
 * read of its key that looks it up, and decoded then with that read's function: one that has
 * ended, has not the shape of an entry, or whose bytes do not decode is dropped, and the node
 * is asked. A read that is fresh drops it and asks the node. A read that reaches no lookup
 * leaves it where it is: `Call.uncached`, `Call.caching(false)`, `Call.rule(fn, false)`, an
 * answer already kept. A memory that is not shared by chain never looks: one under
 * `Call.caching({ shared: false })`, of a transport given for no chain, of `Fn.firstOf`. An
 * entry served is kept until its `until`, on the clock of the program, then follows the rule.
 * It is never written to a store.
 *
 * A hydrated answer counts as the node's: hydrate what your own server made.
 *
 * ```ts
 * yield* Call.hydrate(sent.cache)
 * ```
 *
 * ```text
 * service   none: the memories of the Call.caching in context, else of the process
 * RPC       none
 * ```
 */
export const hydrate = (dehydrated: Dehydrated): Effect.Effect<void> =>
  Effect.withFiber((fiber) => {
    const { registry } = fiber.getRef(Caching);
    const { entries } = (registry.hydrated ??= taking());
    for (const key in dehydrated) entries.set(key, dehydrated[key]);
    return Effect.void;
  });
