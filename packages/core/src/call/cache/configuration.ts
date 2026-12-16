/**
 * How a program keeps the answers of its reads: a value in the context, with one default for
 * the process. `Call.caching` gives another. It imports nothing that reads: a layer that only
 * says how answers are kept ships no cache.
 *
 * ```text
 * registry    where the memories are: one per function and per chain, or per transport
 * off         Call.caching(false): nothing is kept, reads on their way are still shared
 * capacity    answers per memory, unless a function says otherwise
 * shared      one memory per chain (the default), or one per transport
 * store       where answers also go, behind the memory
 * functions   the program's own rule for some functions, by the rules object of each
 * ```
 */
import { Context, type Cache, type Duration, type Effect, type Exit, type Result } from "effect";
import type { Failed } from "../../abi/codec/parameters.ts";
import type * as Fn from "../../contract/Fn.ts";
import type * as Revert from "../../contract/Revert.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Transport from "../../transport/service.ts";
import type { Reader, Request } from "../Call.ts";

/**
 * Where answers go besides the memory: kept across restarts, or between processes. Its key is
 * `<chain id>:<key of the read>`, its value the bytes the contract answered, as hex. A store
 * that fails is a miss: the read asks the node, and what it answers is not written again.
 */
export interface Store {
  /** The bytes kept under `key`, or `undefined`. */
  readonly get: (key: string) => Effect.Effect<string | undefined, unknown>;
  /**
   * Keeps `value` under `key` for `timeToLive`, the rule's time for that answer: a store must
   * let the key expire when it ends. Never called with `0`.
   */
  readonly set: (
    key: string,
    value: string,
    timeToLive: Duration.Duration,
  ) => Effect.Effect<void, unknown>;
}

/** The program's rule for one function: what `Call.rule` takes. */
export interface FunctionCaching<A, E> {
  /** Answers kept in memory. `0`: none, and a store stands alone in front of the node. */
  readonly capacity?: number | undefined;
  /** `true`: one memory per chain. `false`: one per transport. */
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
  /** The function read, with the errors of the contract it was read through. */
  readonly fn: Fn.Any;
  readonly request: Request;
  /** Whether the store is passed by. */
  readonly fresh: boolean;
  /** How its request leaves. */
  readonly sink: Sink;
}

/** The memory of one function, on one chain or one transport: an Effect `Cache` and what it was made for. */
export interface Memory {
  readonly cache: Cache.Cache<string, unknown, unknown, Transport.Transport | Reader>;
  /** The function it was made for. */
  readonly fn: Fn.Any;
  /** The chain it is shared on, `undefined` when it is the memory of one transport alone. */
  readonly chainId: number | undefined;
  /** Whether its keys have no block: the rule is the constant `"Infinity"`. */
  readonly blockless: boolean;
  /** How long its answers hold, fixed when it was made. */
  readonly rule: TimeToLive | undefined;
  /**
   * How a key is read that no read gave: set by `Call.cacheOf`, the only way a program reaches
   * the cache, so that a program that does not use it ships none of it.
   */
  unasked: ((key: string) => Effect.Effect<Pending, never, Reader>) | undefined;
}

/**
 * What a store does in the lookup of a shared memory: asked before the node unless the read is
 * fresh, and what the node answers written to it. Made by `Call.caching` from the program's
 * store, so that a program without one ships none of it.
 */
export type Keep = (
  where: string,
  read: {
    readonly stored: boolean;
    readonly node: Effect.Effect<Hex.Hex, unknown, Transport.Transport>;
    readonly decode: (bytes: Hex.Hex) => Result.Result<unknown, Failed>;
    readonly timeToLive: (value: unknown) => Duration.Duration;
  },
) => Effect.Effect<unknown, unknown, Transport.Transport>;

/** Where the memories of a program are. */
export interface Registry {
  /** The memories shared by chain, by the rules object of their function. */
  readonly byChain: Map<number, Map<object, Memory>>;
  /** The memory each transport reads with, by the rules object: shared or its own. */
  readonly byTransport: WeakMap<Transport.Transport["Service"], Map<object, Memory>>;
}

/** How a program keeps answers. */
export interface Configuration {
  readonly registry: Registry;
  readonly off: boolean;
  readonly capacity: number | undefined;
  readonly shared: boolean | undefined;
  /** The store, as the lookup uses it. */
  readonly keep: Keep | undefined;
  readonly functions: ReadonlyMap<object, FunctionCaching<any, any> | false>;
}

/** A registry with no memory yet. */
export const registry = (): Registry => ({ byChain: new Map(), byTransport: new WeakMap() });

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
      functions: new Map(),
    }),
  },
);
