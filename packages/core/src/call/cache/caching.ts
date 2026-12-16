/**
 * How a program keeps answers, and its hands on what is kept: `Call.caching`, `Call.rule`,
 * `Call.cacheOf`, `Call.keyOf`. Each is dropped from a program that does not use it.
 */
import { type Cache, Context, Duration, Effect, Layer, Result, type Scope } from "effect";
import { unwrap } from "../../abi/codec/parameters.ts";
import * as Internal from "../../contract/internal/call.ts";
import { TypeId } from "../../contract/internal/function.ts";
import type * as Fn from "../../contract/Fn.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import { merge } from "../../internal/merge.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import * as Transport from "../../transport/service.ts";
import type { Reader as ReaderOf, ReadOptions, Request, View } from "../Call.ts";
import { Options } from "../read.ts";
import { Reader } from "../Reader.ts";
import {
  Caching as Configured,
  type Configuration,
  type FunctionCaching,
  type Keep,
  registry,
  type Store,
} from "./configuration.ts";
import { isForever, keyOf as keyIn, memoryOf, ruleOf } from "./memory.ts";

/** The program's rule for one function, made with `Call.rule`: what `functions` of `Call.caching` lists. */
export interface Rule {
  /** The function: its rules object says which memory the rule is for. */
  readonly fn: Fn.Any;
  /** `false`: its answers are never kept. */
  readonly caching: FunctionCaching<any, any> | false;
}

/** What `Call.caching` takes: how a program keeps answers, for every function and for some. */
export interface Caching<E = never, R = never> {
  /**
   * Answers kept in memory, per function and per chain. Default: what the function's rule in
   * the program says, else its definition, else this, else 1,000. `0`: none in memory, and a
   * store stands alone in front of the node.
   */
  readonly capacity?: number | undefined;
  /**
   * `true`: one memory per chain, for every transport given with that chain. `false`: one per
   * transport. A transport given without a chain always has its own. Default `true`.
   */
  readonly shared?: boolean | undefined;
  /**
   * Where answers also go, behind the memory and in front of the node. Made when the layer is
   * built: the layer needs what it needs. Default: the memory only.
   */
  readonly store?: Effect.Effect<Store, E, R> | undefined;
  /** Rules for some functions, made with `Call.rule`: each takes the place of its definition's. */
  readonly functions?: ReadonlyArray<Rule> | undefined;
}

/**
 * The program's rule for one function: in `functions` of `Call.caching`, it takes the place of
 * what the definition says, for every copy of the function a contract makes. `false`: its
 * answers are never kept, in memory or in the store.
 *
 * ```ts
 * Call.caching({ functions: [Call.rule(Erc20.symbol, { timeToLive: "1 day" })] })
 * ```
 */
export const rule = <A, E, F>(
  fn: Fn.Fn<string, any, A, E, "view" | "pure", F>,
  caching: FunctionCaching<A, Fn.Failure<E, F>> | false,
): Rule => ({ fn, caching });

const made = (said: Omit<Configuration, "registry" | "keep">) =>
  Layer.succeed(Configured)({ ...said, registry: registry(), keep: undefined });

/**
 * The store in the lookup of a shared memory: asked first unless the read is fresh, and what the
 * node answers written to it for the rule's time, when it is above 0. A store that fails is a
 * miss, and a write that fails is ignored. Bytes that do not decode are a miss.
 */
const keeping =
  (store: Store): Keep =>
  (where, { stored, node, decode, timeToLive }) => {
    const asked = Effect.flatMap(node, (bytes) =>
      Effect.flatMap(Effect.fromResult(decode(bytes)), (value) => {
        const time = timeToLive(value);
        return Duration.isZero(time)
          ? Effect.succeed(value)
          : Effect.as(Effect.ignore(store.set(where, bytes, time)), value);
      }),
    );
    if (!stored) return asked;
    return Effect.flatMap(
      Effect.orElseSucceed(store.get(where), () => undefined),
      (bytes) => {
        if (bytes === undefined) return asked;
        const found = decode(bytes as Hex.Hex);
        return Result.isSuccess(found) ? Effect.succeed(found.success) : asked;
      },
    );
  };

/**
 * How the program keeps answers, whatever its reader: a layer beside the reader's. Its memory
 * is made when `Call.caching` is called: a layer kept in a constant is one memory however often
 * it is provided, and one made inside a function is a new memory at each call. Inside another
 * `Call.caching`, the inner one holds, whole. `false`: nothing is kept, and reads on their way
 * are still shared.
 *
 * ```text
 * service   gives how reads keep their answers; with a store, needs what the store needs
 * RPC       none
 * ```
 */
export const caching: {
  <E = never, R = never>(options: Caching<E, R>): Layer.Layer<never, E, Exclude<R, Scope.Scope>>;
  (off: false): Layer.Layer<never>;
} = ((options: Caching<any, any> | false): Layer.Layer<never, unknown, unknown> => {
  if (options === false) {
    return made({ off: true, capacity: undefined, shared: undefined, functions: new Map() });
  }
  const said = {
    off: false,
    capacity: options.capacity,
    shared: options.shared,
    functions: new Map(
      (options.functions ?? []).map(({ fn, caching }) => [fn[TypeId].rules, caching]),
    ),
  };
  const { store } = options;
  if (store === undefined) return made(said);
  const kept = registry();
  return Layer.effect(Configured)(
    Effect.map(store, (given): Configuration => ({
      ...said,
      registry: kept,
      keep: keeping(given),
    })),
  );
}) as never;

/**
 * The memory of a function on the chain of the transport, as Effect's `Cache`: `Cache.set`,
 * `invalidate`, `invalidateWhen`, `refresh`, `size`, `keys` work on it, with the keys
 * `Call.keyOf` gives. Made if it is not yet. `Cache.get` on it reads what is not kept, at the
 * latest block for a key without one: it needs the transport and the reader. Under a rule that
 * keeps nothing, `Cache.set` keeps nothing either.
 *
 * ```text
 * service   Transport
 * RPC       none; Cache.get of a key not kept: what a read of it sends
 * ```
 */
export const cacheOf = <A, E, F>(
  fn: Fn.Fn<string, any, A, E, "view" | "pure", F>,
): Effect.Effect<
  Cache.Cache<string, A, Fn.Failure<E, F> | Transport.Error, Transport.Transport | ReaderOf>,
  never,
  Transport.Transport
> =>
  Effect.withFiber((fiber) => {
    const memory = memoryOf(
      fiber.getRef(Configured),
      Context.getUnsafe(fiber.context as Context.Context<Transport.Transport>, Transport.Transport),
      fn,
    );
    // a key no read gave is read through the reader of whoever asks
    memory.unasked ??= (key) =>
      Effect.map(Reader, (reader) => ({
        fn: memory.fn,
        request: requestOf(memory.blockless, key),
        fresh: false,
        sink: reader.call,
      }));
    return Effect.succeed(memory.cache as never);
  });

/** The request a key stands for: at the latest block for a key without one. */
const requestOf = (blockless: boolean, key: string): Request => {
  const parts = key.split(":");
  const block = blockless ? "latest" : parts.shift()!;
  const [to, data, from] = parts as [Address.Address, Hex.Hex, Address.Address?];
  return {
    to,
    data,
    block: /^\d+$/.test(block)
      ? BigInt(block)
      : block.startsWith("0x")
        ? {
            blockHash: block.replace("!", "") as never,
            ...(block.endsWith("!") && { requireCanonical: true }),
          }
        : (block as BlockId.Tag),
    ...(from !== undefined && { from }),
    batch: from === undefined,
  };
};

/**
 * The key of a read in the memory of its function: `<block>:<address>:<calldata>`, and
 * `:<from>` with a sender, in lowercase. A function kept for `"Infinity"` has no block in its
 * key. The block is the one given, else the one piped around, else `"latest"`.
 *
 * ```text
 * service   none
 * RPC       none
 * ```
 */
export const keyOf = <A, E, F>(
  call: View<A, E, F>,
  options?: ReadOptions,
): Effect.Effect<string, AbiError | F> =>
  Effect.withFiber((fiber) => {
    const said = merge(fiber.getRef(Options), options);
    const encoded = Internal.encode(call);
    if (Result.isFailure(encoded)) return Effect.fail(unwrap(encoded.failure) as AbiError | F);
    const { timeToLive } = ruleOf(fiber.getRef(Configured), call.data.fn);
    const { from } = said;
    return Effect.succeed(
      keyIn(isForever(timeToLive), {
        to: call.to,
        data: encoded.success.data,
        block: said.block ?? "latest",
        ...(from !== undefined && { from }),
        batch: false,
      }),
    );
  });
