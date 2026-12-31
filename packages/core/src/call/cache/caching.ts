/**
 * How a program keeps answers, and its hands on what is kept: `Call.caching`, `Call.rule`,
 * `Call.forget`, `Call.cacheOf`, `Call.cacheKey`. Each is dropped from a program that does not use
 * it.
 */
import {
  type Cache,
  Cause,
  Clock,
  Duration,
  Effect,
  type Fiber,
  Layer,
  Result,
  type Scope,
} from "effect";
import { unwrap } from "../../abi/codec/parameters.ts";
import * as Internal from "../../contract/internal/call.ts";
import { TypeId } from "../../contract/internal/function.ts";
import type * as Fn from "../../contract/Fn.ts";
import type * as Revert from "../../contract/Revert.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import { merge } from "../../internal/merge.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import { Keeping } from "../../transport/keeping.ts";
import * as Transport from "../../transport/service.ts";
import type { Reader as ReaderOf, ReadOptions, Request, View } from "../Call.ts";
import { Options } from "../read.ts";
import { Reader } from "../Reader.ts";
import {
  ages,
  Caching as Configured,
  type Configuration,
  type FunctionCaching,
  isForgotten,
  type Keep,
  type Registry,
  registry,
  type Store,
} from "./configuration.ts";
import {
  cached,
  isForever,
  isSettled,
  keeps,
  keyOf as keyIn,
  lifeOf,
  memoryOf,
  ruleOf,
  transportOf,
} from "./memory.ts";

/**
 * The program's rule for one function, made with `Call.rule`: what `functions` of `Call.caching`
 * lists.
 */
export interface Rule {
  /** The function: its rules object says which memory the rule is for. */
  readonly fn: Fn.Any;
  /**
   * `false`: off, its reads past the cache. Typed by no answer in particular, so that one list
   * takes the rules of different functions: `Call.rule` checks each against its function.
   */
  readonly caching: FunctionCaching<never, never> | false;
}

/** What `Call.caching` takes: how a program keeps answers, for every function and for some. */
export interface Caching<E = never, R = never> {
  /**
   * Answers kept in memory, per function and per chain. Default: what the function's rule in
   * the program says, else its definition, else this, else 1,000. Past it, the answer read the
   * longest ago leaves first. `0`: none in memory, reads on their way still shared, and a store
   * stands alone in front of the node.
   */
  readonly capacity?: number | undefined;
  /**
   * `true`: one memory per chain, for every transport given with that chain. `false`: one per
   * transport. A transport given without a chain, or for a `local` chain as anvil, always has
   * its own. Default `true`.
   */
  readonly shared?: boolean | undefined;
  /**
   * Where answers also go, behind the memory and in front of the node:
   * `KeyValueStore.KeyValueStore` of Effect, or functions of your own. Made when the layer is
   * built: the layer needs what it needs. Default: the memory only.
   */
  readonly store?: Effect.Effect<Store, E, R> | undefined;
  /** Rules for some functions, made with `Call.rule`: each takes the place of its definition's. */
  readonly functions?: ReadonlyArray<Rule> | undefined;
}

/**
 * Gives the program's rule for one function: in `functions` of `Call.caching`, it takes the place
 * of what the definition says field by field, for every copy of the function a contract makes. A
 * function given a rule here has a memory even when its definition says nothing. `false`: off, its
 * reads go past the cache, as `Call.uncached`: nothing kept, in memory or in the store, and no read
 * shared with the same read on its way, at a block hash too.
 *
 * ```ts
 * Call.caching({ functions: [Call.rule(Erc20.symbol, { timeToLive: "1 day" })] })
 * ```
 *
 * ```text
 * service   none: what Call.caching is given
 * RPC       none
 * ```
 */
export const rule = <A, E, F>(
  fn: Fn.Fn<string, any, A, E, "view" | "pure", F>,
  caching: FunctionCaching<A, Fn.Failure<E, F>> | false,
): Rule => ({ fn, caching: caching as FunctionCaching<never, never> | false });

const made = (said: Omit<Configuration, "registry" | "keep" | "remove">) =>
  Layer.succeed(Configured)({ ...said, registry: registry(), keep: undefined, remove: undefined });

/**
 * A store's step, which gives nothing when it failed, died or took more than a second, unless it
 * was interrupted. A second is far above what a store takes, and what a reader waits for one that
 * hangs.
 */
const survived = <A>(step: () => Effect.Effect<A, unknown>) =>
  Effect.catchCause(Effect.timeout(Effect.suspend(step), "1 second"), (cause) =>
    Cause.hasInterrupts(cause) ? Effect.failCause(cause as Cause.Cause<never>) : Effect.undefined,
  );

/**
 * The reads that ask the node and will write a store, by their lookup's fiber, with the key they
 * write. One that is no longer there when it is answered was forgotten meanwhile, and writes
 * nothing.
 */
type Writing = Map<Fiber.Fiber<unknown, unknown>, string>;

/**
 * The store in a lookup: asked first unless the read is fresh, and what the node answers written to
 * it for the rule's time, when it is above 0. A store that fails, dies or hangs is a miss, and such
 * a write is ignored. Bytes that do not decode are a miss.
 *
 * A value is `<when the node was asked>:<bytes>`. It is served while it is younger than the rule of
 * this read, and kept in memory for what is left: how long the store held it, and the rule it was
 * written under, do not matter. A value with no time is a miss, and so is one of a time to come.
 */
const keeping =
  (store: Store, writing: Writing, kept: Registry): Keep =>
  ({ memory, key, fresh }, node, decode, rule, fiber) => {
    // a rule that keeps nothing asks no store
    if (!keeps(rule)) return undefined;
    const where = `${memory.chainId}:${key}`;
    const now = () => fiber.getRef(Clock.Clock).currentTimeMillisUnsafe();
    const asked = Effect.suspend(() => {
      const at = now();
      ages.set(fiber, { at });
      writing.set(fiber, where);
      const answered = Effect.flatMap(node, (bytes) =>
        Effect.flatMap(Effect.fromResult(decode(bytes)), (value) => {
          const life = lifeOf(rule, value);
          return Effect.withFiber((current) =>
            // nobody could say of which chain the answer is: it is given, and not kept
            life === 0 || !writing.has(fiber) || current.getRef(Keeping)?.doubted
              ? Effect.succeed(value)
              : Effect.as(
                  survived(() => store.set(where, `${at}:${bytes}`, Duration.millis(life))),
                  value,
                ),
          );
        }),
      );
      return Effect.onExit(answered, () => {
        writing.delete(fiber);
        return Effect.void;
      });
    });
    if (fresh) return asked;
    return Effect.flatMap(
      survived(() => store.get(where)),
      (held) => {
        const [, at, bytes] = /^(\d+):(0x.*)$/.exec(held ?? "") ?? [];
        // an answer of a time to come: a clock was wrong, there or here, and its age is not known
        if (bytes === undefined || !(Number(at) <= now())) return asked;
        // the store could not delete it, or another program wrote it since
        if (isForgotten(kept, where, Number(at))) return asked;
        const found = decode(bytes as Hex.Hex);
        if (Result.isFailure(found)) return asked;
        // too old for the rule of this read
        if (Number(at) + lifeOf(rule, found.success) <= now()) return asked;
        ages.set(fiber, { at: Number(at) });
        return Effect.succeed(found.success);
      },
    );
  };

/** The store in `Call.forget`: the key deleted, and written by no read already on its way. */
const removing =
  (store: Store, writing: Writing) =>
  (where: string): Effect.Effect<unknown> =>
    survived(() => {
      for (const [fiber, key] of writing) if (key === where) writing.delete(fiber);
      return store.remove?.(where) ?? Effect.void;
    });

/**
 * Layer: how the program keeps answers, whatever its reader. It goes beside the reader's. Its
 * memory is made when `Call.caching` is called: a layer kept in a constant is one memory however
 * often it is provided, and one made inside a function is a new memory at each call. Inside another
 * `Call.caching`, the inner one holds, whole. `false`: off, every read goes past the cache, as
 * `Call.uncached` does for one: nothing kept, and no read shared with the same read on its way, at
 * a block hash too.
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
      (options.functions ?? []).map(({ fn, caching }) => [
        fn[TypeId].rules,
        // with the errors of its function: a revert the rule is given is theirs
        caching && { ...caching, errors: fn[TypeId].errors },
      ]),
    ),
  };
  const { store } = options;
  if (store === undefined) return made(said);
  const kept = registry();
  const writing: Writing = new Map();
  return Layer.effect(Configured)(
    Effect.map(store, (given): Configuration => ({
      ...said,
      registry: kept,
      keep: keeping(given, writing, kept),
      remove: removing(given, writing),
    })),
  );
}) as never;

/**
 * Gives the memory of a function for the transport, as Effect's `Cache`: the one of its chain, or
 * its own on a local chain, under `shared: false` or given for no chain. `Cache.set`, `invalidate`,
 * `invalidateWhen`, `refresh`, `size`, `keys` work on it, with the keys `Call.cacheKey` gives. Made
 * if it is not yet. `Cache.get` on it reads what is not kept, at the latest block for a key without
 * one: it needs the transport and the reader. A revert is kept as the node gave it, a
 * `Revert.Unknown`: a read of the function decodes it with the errors of its own contract,
 * `Cache.get` gives it as it is. Under a rule that keeps nothing, `Cache.set` keeps nothing either.
 * A function with no rule is read past its memory, except at a block hash: what is set there is not
 * found by its reads at another block. A function that is off (`Call.caching(false)`,
 * `Call.rule(fn, false)`) is read past it at every block.
 *
 * ```text
 * service   Transport
 * RPC       none; Cache.get of a key not kept: what a read of it sends
 * ```
 */
export const cacheOf = <A, E, F>(
  fn: Fn.Fn<string, any, A, E, "view" | "pure", F>,
): Effect.Effect<
  Cache.Cache<
    string,
    A,
    Revert.Unknown | AbiError | F | Transport.Error,
    Transport.Transport | ReaderOf
  >,
  never,
  Transport.Transport
> =>
  Effect.withFiber((fiber) => {
    const memory = memoryOf(fiber.getRef(Configured), transportOf(fiber), fn);
    // a key no read gave is read through the reader of whoever asks
    memory.unasked ??= (key) =>
      Effect.map(Reader, (reader) => ({
        memory,
        key,
        fn: memory.fn,
        request: requestOf(memory.blockless, key, memory.fn[TypeId].rules.gas),
        fresh: false,
        sink: reader.call,
      }));
    return Effect.succeed(memory.cache as never);
  });

/**
 * The request a key stands for, with its function's weight: at the latest block for a key without
 * one.
 */
const requestOf = (blockless: boolean, key: string, weight: bigint | undefined): Request => {
  const parts = key.split(":");
  // a wallet given for no chain keeps nothing for good, and `Call.cacheKey` gives its keys no block
  const block = blockless || parts[0]!.length === 42 ? "latest" : parts.shift()!;
  const [to, data, from] = parts as [Address.Address, Hex.Hex, Address.Address?];
  return {
    to,
    data,
    block: /^\d+$/.test(block)
      ? BigInt(block)
      : block.startsWith("0x")
        ? {
            blockHash: block.replace("!", "") as Hash.Hash,
            ...(block.endsWith("!") && { requireCanonical: true }),
          }
        : (block as BlockId.Tag),
    ...(from !== undefined && { from }),
    batch: from === undefined,
    // the weight a read of its function gives, so that it is cut as one
    ...(weight !== undefined && { weight }),
  };
};

/**
 * What the compiler says of a key that is no option: the type of such a key is a sentence. It is
 * `never` for a value of type `any`, which fits a sentence too.
 */
type Unknown<O, Of extends string> = {
  readonly [K in Exclude<keyof O, keyof ReadOptions>]: unknown extends O[K]
    ? never
    : K extends "blockNumber" | "blockTag" | "blockHash"
      ? `\`${K}\` is no option of ${Of}: give \`block\``
      : K extends "account"
        ? `\`account\` is no option of ${Of}: give \`from\``
        : `\`${K & string}\` is no option of ${Of}`;
};

/**
 * Gives the key of a read in the memory of its function: `<block>:<address>:<calldata>`, and
 * `:<from>` with a sender, in lowercase. A function kept for `"Infinity"` has no block in its key:
 * the rule is the one of the `Call.caching` in context, so the key is too. The block is the one
 * given, else the one piped around, else `"latest"`.
 *
 * ```text
 * service   none
 * RPC       none
 * ```
 */
export const cacheKey = <
  A,
  E,
  F,
  O extends ReadOptions & Unknown<O, "Call.cacheKey"> = ReadOptions,
>(
  call: View<A, E, F>,
  options?: O,
): Effect.Effect<string, AbiError | F> =>
  Effect.withFiber((fiber) => {
    const { timeToLive } = ruleOf(fiber.getRef(Configured), call.data.fn);
    return Effect.map(requestIn(fiber, call, options), (request) =>
      keyIn(isForever(timeToLive), request),
    );
  });

/** What a read of a call asks where it is run: with what is piped around. */
const requestIn = <A, E, F>(
  fiber: Fiber.Fiber<unknown, unknown>,
  call: View<A, E, F>,
  options: ReadOptions | undefined,
): Effect.Effect<Request, AbiError | F> => {
  const { block = "latest", from } = merge(fiber.getRef(Options), options);
  const encoded = Internal.encode(call);
  return Result.isFailure(encoded)
    ? Effect.fail(unwrap(encoded.failure) as AbiError | F)
    : Effect.succeed({
        to: call.to,
        data: encoded.success.data,
        block,
        ...(from !== undefined && { from }),
        batch: false,
      });
};

/** How many keys are remembered as forgotten. */
const FORGOTTEN = 1000;

/**
 * Drops what a read kept, where the next read of the program looks: in the memory of its function,
 * in the store of its `Call.caching` when it can delete, and in what `Call.hydrate` gave. The next
 * read asks the node. A read already on its way is answered as it would have been, and its answer
 * is not kept: it may be from before the write. One asked before is not taken later either, from a
 * store that could not delete it or from `Call.hydrate`, for the last 1,000 calls forgotten.
 *
 * The answer dropped is the one of this call, at the block given, else the one piped around, else
 * `"latest"`, and with the same sender. Name the function the program reads with: one made by
 * `Fn.rules` or `Contract.rules` has a memory of its own. Another process keeps what its memory
 * has. A function that keeps nothing has nothing to drop.
 *
 * ```ts
 * yield* Tx.send(token.approve(spender, amount))
 * yield* Call.forget(token.allowance(me, spender))
 * ```
 *
 * ```text
 * service   Transport
 * RPC       none
 * ```
 */
export const forget = <A, E, F, O extends ReadOptions & Unknown<O, "Call.forget"> = ReadOptions>(
  call: View<A, E, F>,
  options?: O,
): Effect.Effect<void, AbiError | F, Transport.Transport> =>
  Effect.withFiber((fiber) =>
    Effect.flatMap(requestIn(fiber, call, options), (request) => {
      const { fn } = call.data;
      const configuration = fiber.getRef(Configured);
      if (!cached(configuration, fn, isSettled(request.block))) return Effect.void;
      const memory = memoryOf(configuration, transportOf(fiber), fn);
      const key = keyIn(memory.blockless, request);
      const forgotten = memory.forget(key);
      if (memory.chainId === undefined) return forgotten;
      const where = `${memory.chainId}:${key}`;
      const { forgotten: since, hydrated } = configuration.registry;
      // the one forgotten the longest ago leaves first
      since.delete(where);
      since.set(where, fiber.getRef(Clock.Clock).currentTimeMillisUnsafe());
      if (since.size > FORGOTTEN) since.delete(since.keys().next().value!);
      const remove = ruleOf(configuration, fn).store ? configuration.remove : undefined;
      hydrated?.entries.delete(where);
      // the store first: a read made meanwhile is dropped with the memory
      return remove === undefined ? forgotten : Effect.andThen(remove(where), forgotten);
    }),
  );
