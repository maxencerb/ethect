/**
 * The cache a server sent, taken by a browser: `Call.hydrate`. Shipped only by a program that
 * imports it: the read path calls what it puts on the registry, without knowing what it is.
 *
 * ```text
 * given     merged by key, the later winning; then every entry held for a key a memory of
 *           its chain holds unexpired or has on its way removed, and those that ended; none
 *           read
 * a lookup  of a memory that is sent, before the store: the entry under its key taken out,
 *           served when it has time left, by its own end and by the rule here, and its bytes
 *           decode, else dropped; dropped by a fresh read
 * kept      as the rule keeps the answer since its node was asked, and never past the entry's
 *           end
 * ```
 */
import { Clock, Effect, Result } from "effect";
import type * as Hex from "../../primitives/Hex.ts";
import { lifeOf } from "./memory.ts";
import {
  ages,
  Caching,
  type Dehydrated,
  type Hydrated,
  isForgotten,
  type Registry,
} from "./configuration.ts";

/**
 * What was hydrated into one registry, and how a lookup takes an entry: out of it, whatever
 * follows. A fresh read drops it. Else it is served when it has time left on the clock of the
 * lookup's fiber, by its own end and by the rule here, and its bytes decode with the function read;
 * it is dropped otherwise, as one asked before `Call.forget`, and the lookup goes on. Served, it is
 * kept as the rule keeps it from the time its node was asked, and never past the entry's `until`.
 */
const taking = (registry: Registry): Hydrated => {
  const entries = new Map<string, unknown>();
  return {
    entries,
    take: (memory, pending, decode, timeToLive, fiber) => {
      // a memory that is not shared by chain, or stands alone, never looks
      if (memory.chainId === undefined) return undefined;
      const { key } = pending;
      const where = `${memory.chainId}:${key}`;
      const entry = entries.get(where);
      if (entry === undefined) return undefined;
      entries.delete(where);
      if (pending.fresh) return undefined;
      // as it was given: what is no object has no `answer`, and is dropped below
      const { answer, at, until } = Object(entry) as {
        readonly answer?: unknown;
        readonly at?: unknown;
        readonly until?: unknown;
      };
      if (typeof answer !== "string") return undefined;
      const now = fiber.getRef(Clock.Clock).currentTimeMillisUnsafe();
      // asked at a time to come: this clock is behind the server's, by that much at least
      const behind = typeof at === "number" ? Math.max(0, at - now) : 0;
      if (until !== undefined && !(typeof until === "number" && until - behind > now))
        return undefined;
      const decoded = decode(answer as Hex.Hex);
      if (Result.isFailure(decoded)) return undefined;
      const asked = typeof at === "number" ? at - behind : now;
      // a server that keeps its answers sends again the one of before
      if (isForgotten(registry, where, typeof at === "number" && behind === 0 ? at : undefined))
        return undefined;
      // too old for the rule here. One that keeps nothing serves it once
      const life = lifeOf(timeToLive, decoded.success);
      if (life > 0 && asked + life <= now) return undefined;
      ages.set(fiber, { at: asked, until: until === undefined ? undefined : until - behind });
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
 * key whose lookup runs, and decoded then with that read's function: one that has ended, is older
 * than the program's rule for it, was asked before the program forgot that read, has not the shape
 * of an entry, or whose bytes do not decode is dropped, and the node is asked. A
 * read that is fresh drops it and asks the node. A read that runs no lookup leaves it where it
 * is: `Call.uncached`, `Call.caching(false)`, `Call.rule(fn, false)`. A memory that is not
 * shared by chain never looks: one under `Call.caching({ shared: false })`, of a transport given
 * for no chain or for a `local` chain as anvil, of `Fn.firstOf`. An entry served is kept as the
 * program's rule keeps that answer from its `at`, when the server's node was asked, and never past
 * its `until`, on the clock of the program. One asked at a time to come shows a clock behind the
 * server's: both times are brought back by the difference. A rule that keeps nothing for the
 * answer serves it once. It is never written to a store.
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
    const { entries } = (registry.hydrated ??= taking(registry));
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
