/**
 * How a program keeps the answers of its reads: a value in the context, with one default for
 * the process. `Call.caching` gives another. It imports nothing that reads: a layer that only
 * says how answers are kept ships no cache.
 *
 * ```text
 * registry    where the memories are: one per function and per chain, or per transport
 * off         Call.caching(false): every read past the cache, nothing kept or shared
 * capacity    answers per memory, unless a function says otherwise
 * shared      one memory per chain (the default), or one per transport
 * store       where answers also go, behind the memory
 * functions   the program's own rule for some functions, by the rules object of each
 * ```
 */
import {
  Context,
  type Cache,
  type Duration,
  type Effect,
  type Exit,
  type Fiber,
  type Result,
} from "effect";
import type { Failed } from "../../abi/codec/parameters.ts";
import type * as Err from "../../contract/Err.ts";
import type * as Fn from "../../contract/Fn.ts";
import type * as Revert from "../../contract/Revert.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Transport from "../../transport/service.ts";
import type { Reader, Request } from "../Call.ts";

/**
 * Where answers go besides the memory: kept across restarts, or between processes. A
 * `KeyValueStore` of Effect is one: this is what the cache calls of it, so that a store of your own
 * is no more than that. Its key is `<chain id>:<key of the read>`, its value
 * `<milliseconds>:<hex>`: when the node was asked, and the bytes the contract answered. Asked only
 * for a function whose rule can keep an answer, on a memory shared by chain.
 *
 * An answer found is served while it is younger than the rule of the read, however long the store
 * held it: a store that lets nothing expire is right too.
 *
 * A `get` that fails, dies or takes more than a second is a miss: the read asks the node. Such a
 * `set` is ignored: the read still gives what the node answered. An interruption stays one.
 */
export interface Store {
  /** The value kept under `key`, as it was given to `set`. None: `undefined` or `null`. */
  readonly get: (key: string) => Effect.Effect<string | null | undefined, unknown>;
  /**
   * Keeps `value` under `key`. After `timeToLive`, the rule's time for that answer, no read of
   * that rule takes it: the store can let the key expire. A `KeyValueStore` takes no notice of it.
   * Never called with `0`.
   */
  readonly set: (
    key: string,
    value: string,
    timeToLive: Duration.Duration,
  ) => Effect.Effect<void, unknown>;
  /**
   * Deletes what is kept under `key`: `Call.forget` calls it. Without it, a store gives what it has
   * until the rule ends. As `set`, it has a second, and is ignored when it fails.
   */
  readonly remove?: ((key: string) => Effect.Effect<void, unknown>) | undefined;
}

/** The program's rule for one function: what `Call.rule` takes. */
export interface FunctionCaching<A, E> {
  /**
   * Answers kept in memory. Past it, the answer read the longest ago leaves first. `0`: none,
   * reads on their way still shared, and a store stands alone in front of the node.
   */
  readonly capacity?: number | undefined;
  /** `true`: one memory per chain. `false`: one per transport, as on a `local` chain always. */
  readonly shared?: boolean | undefined;
  /** How long an answer holds: in place of what the definition says. */
  readonly timeToLive?: Duration.Input | ((exit: Exit.Exit<A, E>) => Duration.Input) | undefined;
  /** `false`: this function's answers stay out of the store. Default `true`. */
  readonly store?: boolean | undefined;
}

/** How long an answer holds, as a rule says it. */
export type TimeToLive = Duration.Input | ((exit: Exit.Exit<unknown, unknown>) => Duration.Input);

/** How a request leaves: the reader's `call`, or what `Call.all` gives around its reads. */
export type Sink = (
  request: Request,
) => Effect.Effect<Hex.Hex, Revert.Unknown | Transport.Error, Transport.Transport>;

/** The read a lookup serves: the first caller's, as the lookup runs with its context. */
export interface Pending {
  /** The memory and the key it is read under: a lookup serves only its own. */
  readonly memory: Memory;
  readonly key: string;
  /** The function read, with the errors of the contract it was read through. */
  readonly fn: Fn.Any;
  readonly request: Request;
  /** Whether the node is asked in any case, and the store passed by. */
  readonly fresh: boolean;
  /** How its request leaves. */
  readonly sink: Sink;
  /** What a read asked aside was answered, and the fiber it was in: nobody is asked again. */
  readonly answered?:
    | { readonly exit: Exit.Exit<unknown, unknown>; readonly by: Fiber.Fiber<unknown, unknown> }
    | undefined;
}

/**
 * Told the memory and the key of a read that goes through a memory, when it is planned: what
 * `Call.recorded` gives is what is still kept under them when the effect ends.
 */
export type Note = (memory: Memory, key: string) => void;

/**
 * The memory of one function, on one chain or one transport: an Effect `Cache` of what the
 * node said, the answer decoded on success and the revert as the node gave it on failure.
 */
export interface Memory {
  readonly cache: Cache.Cache<string, unknown, unknown, Transport.Transport | Reader>;
  /** The reads a transport makes while the same read of another one is on its way: none is kept. */
  readonly aside: (transport: Transport.Transport["Service"]) => Memory["cache"];
  /**
   * Drops what is kept under a key. A read on its way is joined by no other from then on, and what
   * it is answered is not kept.
   */
  readonly forget: (key: string) => Effect.Effect<void>;
  /** The function it was made for: its outputs decode every answer kept. */
  readonly fn: Fn.Any;
  /** Whether its keys have no block: the rule is the constant `"Infinity"`. */
  readonly blockless: boolean;
  /**
   * The chain it is shared on, which prefixes its keys when its answers are sent: `undefined`
   * for a transport's own memory, and for one that stands alone (`Fn.firstOf`'s). Such a memory
   * is never dehydrated, recorded or hydrated.
   */
  readonly chainId: number | undefined;
  /**
   * How a key is read that no read gave: set by `Call.cacheOf`, the only way a program reaches
   * the cache, so that a program that does not use it ships none of it.
   */
  unasked: ((key: string) => Effect.Effect<Pending, never, Reader>) | undefined;
}

/**
 * What a store does in a lookup: nothing, `undefined`, when the rule `timeToLive` can keep no
 * answer; else asked before the node unless the read is fresh, and what the node answers written to
 * it for the time the rule gives the decoded answer. Made by `Call.caching` from the program's
 * store, so that a program without one ships none of it.
 */
export type Keep = (
  pending: Pending,
  node: Effect.Effect<Hex.Hex, unknown, Transport.Transport>,
  decode: (bytes: Hex.Hex) => Result.Result<unknown, Failed>,
  timeToLive: TimeToLive | undefined,
  fiber: Fiber.Fiber<unknown, unknown>,
) => Effect.Effect<unknown, unknown, Transport.Transport> | undefined;

/**
 * What a server sends of what its reads keep, and what a browser takes: `Call.dehydrate` and
 * `Call.recorded` make it, `Call.hydrate` takes it. Plain data: `JSON.stringify` takes it, and
 * two merge with a spread. A program never reads it.
 *
 * One entry per answer kept, under the key a store has, `<chain id>:<key of the read>`: the answer
 * encoded back, as hex, so that a bigint never travels (the bytes the contract answered, except
 * through an `Abi.oneOf` read by a type that is not its first), when its node was asked, and when
 * it ends, in the milliseconds of the clock (since 1970 on the default one). No `until`: never. No
 * `at`: it is not known, and counts as asked when it is taken.
 *
 * A page may be of another release than its server. What it does not know in an entry is passed by,
 * and one without an `answer` is dropped: the node is asked. So a field that comes to mean something
 * else takes another name.
 */
export interface Dehydrated {
  readonly [key: string]: {
    readonly answer: string;
    readonly at?: number;
    readonly until?: number;
  };
}

/**
 * How a lookup takes what was hydrated under its key: given the memory, the read, how its bytes
 * decode, the rule it is kept by, and the lookup's fiber, whose clock says the time. The value
 * served, or `undefined` for the store and the node.
 */
export type Take = (
  memory: Memory,
  pending: Pending,
  decode: (bytes: Hex.Hex) => Result.Result<unknown, Failed>,
  timeToLive: TimeToLive | undefined,
  fiber: Fiber.Fiber<unknown, unknown>,
) => Effect.Effect<unknown> | undefined;

/**
 * What was hydrated and not taken yet, by key with its chain, and how a lookup takes it. Set by
 * `Call.hydrate`, so that a program that never hydrates ships none of it.
 */
export interface Hydrated {
  readonly entries: Map<string, unknown>;
  readonly take: Take;
}

/** How old an answer is, in the clock's milliseconds. */
export interface Age {
  /** When the node was asked: a rule counts from there. */
  readonly at: number;
  /** When it ends at the latest, whatever the rule here: a server's rule may be shorter. */
  readonly until?: number | undefined;
}

/**
 * The age of what each lookup gives, by its fiber. A lookup says that it asks now, and who serves
 * an older answer in it says its own: a store, `Call.hydrate`, a read that was asked aside.
 */
export const ages = new WeakMap<Fiber.Fiber<unknown, unknown>, Age>();

/** Where the memories of a program are, each held as long as the rules object of its function. */
export interface Registry {
  /** The memories shared by chain, by the rules object of their function. */
  readonly byChain: Map<number, WeakMap<object, Memory>>;
  /** The memory each transport reads with, by the rules object: shared or its own. */
  readonly byTransport: WeakMap<Transport.Transport["Service"], WeakMap<object, Memory>>;
  /**
   * The memories shared by chain, which `Call.dehydrate` walks and `Call.hydrate` looks in. Held
   * weakly: a memory is freed with its function. A ref whose memory is gone is removed by the
   * walk, and by an adding that brings the set to a power of two. Empty where there is no
   * `WeakRef`.
   */
  readonly kept: Set<{ deref(): Memory | undefined }>;
  /** Set by `Call.hydrate`. */
  hydrated?: Hydrated | undefined;
  /**
   * When `Call.forget` was run for a key, with its chain: the last 1,000. A store and a server can
   * still give the answer of before.
   */
  readonly forgotten: Map<string, number>;
}

/** Whether an answer was forgotten since the time it was asked, or may have been: `at` is not known. */
export const isForgotten = (
  { forgotten }: Registry,
  where: string,
  at: number | undefined,
): boolean => {
  const since = forgotten.get(where);
  return since !== undefined && (at === undefined || at <= since);
};

/** How a program keeps answers. */
export interface Configuration {
  readonly registry: Registry;
  readonly off: boolean;
  readonly capacity: number | undefined;
  readonly shared: boolean | undefined;
  /** The store, as the lookup that runs under this configuration uses it. */
  readonly keep: Keep | undefined;
  /** The store, as `Call.forget` uses it: with a key and its chain. */
  readonly remove: ((where: string) => Effect.Effect<unknown>) | undefined;
  /** With the errors of the function each rule was written on. */
  readonly functions: ReadonlyMap<
    object,
    (FunctionCaching<never, never> & { readonly errors?: ReadonlyArray<Err.Any> }) | false
  >;
}

/** A registry with no memory yet. */
export const registry = (): Registry => ({
  byChain: new Map(),
  byTransport: new WeakMap(),
  kept: new Set(),
  forgotten: new Map(),
});

/**
 * How the reads inside an effect keep their answers. By default, one registry for the process:
 * each function keeps what its definition says, shared by chain, with no store.
 */
export const Caching: Context.Reference<Configuration> = Context.Reference<Configuration>(
  "@ethect/core/Call/Caching",
  {
    defaultValue: () => ({
      registry: registry(),
      off: false,
      capacity: undefined,
      shared: undefined,
      keep: undefined,
      remove: undefined,
      functions: new Map(),
    }),
  },
);
