/**
 * The cache a server sent, taken by a browser: `Call.hydrate`. Shipped only by a program that
 * imports it: the read path calls what it puts on the registry, without knowing what it is.
 *
 * ```text
 * given     merged by key, the later winning; then every entry held for a key a memory of
 *           its chain holds unexpired or has on its way removed, and those that ended; none
 *           read
 * a lookup  of a memory that is sent, before the store: the entry under its key taken out,
 *           served when it has time left and its bytes decode, else dropped; dropped by a
 *           fresh read
 * kept      as the rule keeps the answer, and never past the entry's end
 * ```
 */
import { Clock, Effect, MutableHashMap, Option, Result } from "effect";
import type * as Hex from "../../primitives/Hex.ts";
import { Caching, type Dehydrated, type Hydrated } from "./configuration.ts";

/**
 * What was hydrated into one registry, and how a lookup takes an entry: out of it, whatever
 * follows. A fresh read drops it. Else it is served when it has time left on the clock of the
 * lookup's fiber and its bytes decode with the function read; it is dropped otherwise, and the
 * lookup goes on. Served, it is kept as the rule keeps it: Effect gives the entry its end when
 * the lookup ends, and an observer of the lookup's fiber, told after, brings that end down to
 * the entry's `until`. A lookup interrupted keeps nothing, and the observer finds nothing.
 *
 * "Told after" is Effect 4.2.2's order, not a promise of `Fiber.addObserver`: a fiber calls its
 * observers in the order they were added, and `Cache`'s `runLookup` adds its own before the
 * lookup runs. Should that change, the tests of "what Call.hydrate relies on in Effect" go red,
 * which say it as Effect does, and so does the table's "served 40 s, then asked". Under
 * `"Infinity"` the order does not show: Cache gives such an entry no end to overwrite.
 *
 * A known window, not closed: a fiber that joined the lookup before the taking resumes among
 * those observers, before the taking's. A `Call.dehydrate`, or the end of a `Call.recorded`,
 * that it runs in that same step sends the rule's end (none under `"Infinity"`) for the entry's,
 * which is lowered right after. It opens only when the lookup's fiber yields before the taking,
 * some 26 operations into its first run: never under Effect's default of 2,048 before a yield.
 */
const taking = (): Hydrated => {
  const entries = new Map<string, unknown>();
  return {
    entries,
    take: (memory, pending, decode, fiber) => {
      // a memory that is not shared by chain, or stands alone, never looks
      if (memory.chainId === undefined) return undefined;
      const { key } = pending;
      const where = `${memory.chainId}:${key}`;
      const entry = entries.get(where);
      if (entry === undefined) return undefined;
      entries.delete(where);
      if (pending.fresh) return undefined;
      // as it was given: what is no object has no `answer`, and is dropped below
      const { answer, until } = Object(entry) as {
        readonly answer?: unknown;
        readonly until?: unknown;
      };
      if (typeof answer !== "string") return undefined;
      if (
        until !== undefined &&
        !(typeof until === "number" && until > fiber.getRef(Clock.Clock).currentTimeMillisUnsafe())
      )
        return undefined;
      const decoded = decode(answer as Hex.Hex);
      if (Result.isFailure(decoded)) return undefined;
      if (until !== undefined) {
        fiber.addObserver(() => {
          const kept = Option.getOrUndefined(MutableHashMap.get(memory.cache.map, key));
          // the entry this lookup made, kept by the rule, for good, or past the entry's end:
          // brought down to it. Another lookup's entry under the key keeps its own end
          if ((kept?.fiber as unknown) === fiber && (kept!.expiresAt ?? Infinity) > until)
            kept!.expiresAt = until;
        });
      }
      return Effect.succeed(decoded.success);
    },
  };
};

/**
 * Takes what a server sent, `Call.dehydrate`'s or `Call.recorded`'s, into the memories of the
 * program: a read whose key is in it is answered from it, with no request. Run it before the
 * first read, under the same `Call.caching` as the reads, or under none. Run again, it merges:
 * the later entry of a key wins.
 *
 * It cannot fail. An entry whose key a memory of its chain already holds, unexpired, or is
 * reading, is removed, whether this call gave it or an earlier one: the next read of that key
 * asks for it as it would have. Where there is no `WeakRef` this is not known, and such an
 * entry waits for the next lookup of its key. The entries held that have ended are removed,
 * and a value that is no object gives none.
 *
 * Nothing else is checked when it is given. An entry is taken once, by the first read of its
 * key whose lookup runs, and decoded then with that read's function: one that has ended, has
 * not the shape of an entry, or whose bytes do not decode is dropped, and the node is asked. A
 * read that is fresh drops it and asks the node. A read that runs no lookup leaves it where it
 * is: `Call.uncached`, `Call.caching(false)`, `Call.rule(fn, false)`. A memory that is not
 * shared by chain never looks: one under `Call.caching({ shared: false })`, of a transport given
 * for no chain or for a `local` chain as anvil, of `Fn.firstOf`. An entry served is kept as the
 * program's rule keeps that answer from now, and never past its `until`, on the clock of the
 * program: a rule that keeps nothing for it serves it once. It is never written to a store.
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
    const now = fiber.getRef(Clock.Clock).currentTimeMillisUnsafe();
    const { entries } = (registry.hydrated ??= taking());
    // the entries held that ended leave
    for (const [where, entry] of entries) {
      const until = (entry as { readonly until?: unknown } | null)?.until;
      if (typeof until === "number" && until <= now) entries.delete(where);
    }
    // `Call.hydrate(JSON.parse(text))` compiles with `any`: a value that is no object gives none
    // (`for…in` over `null` reads nothing; over a string, its characters)
    if (typeof dehydrated === "object")
      for (const where in dehydrated) entries.set(where, dehydrated[where]);
    // a key the program holds, unexpired, or is reading: its next lookup asks for it as it
    // would. Whatever gave its entry, this call or an earlier one
    for (const ref of registry.kept) {
      const memory = ref.deref();
      if (memory !== undefined)
        for (const [key, { expiresAt }] of memory.cache.map)
          if ((expiresAt ?? Infinity) > now) entries.delete(`${memory.chainId}:${key}`);
    }
    return Effect.void;
  });
