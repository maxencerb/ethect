/**
 * The memory of a function: an Effect `Cache` whose lookup is the read, made at the first read
 * of the function on a chain, or on a transport.
 *
 * ```text
 * the key         <block>:<to>:<data>, and :<from> with a sender; no block for "Infinity"
 * the lookup      the store, when the rule can keep and the read is not fresh, then the node
 * what is kept    the answer decoded; a revert as the node gave it, which each reader decodes
 *                 with its own function
 * how long        the rule, given the exit: a failure of the node 0; at a block hash an
 *                 answer is kept for good, in memory only
 * ```
 */
import { Cache, Context, Duration, Effect, Exit } from "effect";
import { fromCodec } from "../../abi/codec/parameters.ts";
import { decode as revertOf } from "../../contract/internal/error.ts";
import { decodeOutput, type Rules, TypeId } from "../../contract/internal/function.ts";
import type * as Fn from "../../contract/Fn.ts";
import { chainOf } from "../../internal/chain.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import type { Transport as Node } from "../../transport/service.ts";
import type { Reader, Request } from "../Call.ts";
import { Caching } from "./configuration.ts";
import type {
  Configuration,
  FunctionCaching,
  Memory,
  Pending as Asked,
  TimeToLive,
} from "./configuration.ts";

export type { Sink } from "./configuration.ts";
/** The read a lookup serves. */
export type Pending = Asked;

/**
 * The read a lookup serves, given around its `Cache.get`. A lookup serves it only when it is of
 * its memory and its key: inside a reader of the program's own, another read's can be in context.
 */
export const Pending: Context.Reference<Pending | undefined> = Context.Reference<
  Pending | undefined
>("@ethect/core/Call/Pending", { defaultValue: () => undefined });

const zero = Duration.zero;

/** Whether a rule says, as a constant, that an answer holds at every block. */
export const isForever = (rule: TimeToLive | undefined): boolean => {
  if (rule === undefined || typeof rule === "function") return false;
  const decoded = Duration.fromInput(rule);
  return decoded._tag === "Some" && !Duration.isFinite(decoded.value);
};

/** What the rule gives an exit: a duration keeps an answer, never a failure. */
export const ruled = (
  rule: TimeToLive | undefined,
  exit: Exit.Exit<unknown, unknown>,
): Duration.Input =>
  rule === undefined
    ? zero
    : typeof rule === "function"
      ? rule(exit)
      : Exit.isSuccess(exit)
        ? rule
        : zero;

/**
 * Whether a read failed for the node, not for the contract: a failure of the transport, a
 * defect, an interruption. Such a failure is never kept, and fails a whole `Call.all`.
 */
export const ofNode = (exit: Exit.Exit<unknown, unknown>): boolean => {
  if (Exit.isSuccess(exit)) return false;
  const failed = exit.cause.reasons.find((reason) => reason._tag === "Fail");
  if (failed === undefined) return true;
  const tag = (failed.error as { readonly _tag?: unknown } | undefined)?._tag;
  return tag === "RpcError" || tag === "TransportError";
};

/** The block of a key: a tag as its word, a number in decimal, a hash as the hash. */
export const blockKey = (block: BlockId.BlockId): string =>
  typeof block === "string"
    ? block
    : typeof block === "bigint"
      ? block.toString()
      : "blockHash" in block
        ? // a hash the node must find on the canonical chain is a key of its own
          `${block.blockHash.toLowerCase()}${block.requireCanonical === true ? "!" : ""}`
        : block.blockNumber.toString();

/** The key of a request in the memory of its function. */
export const keyOf = (blockless: boolean, request: Request): string => {
  const at = `${request.to!.toLowerCase()}:${request.data}`;
  const key = blockless ? at : `${blockKey(request.block)}:${at}`;
  return request.from === undefined ? key : `${key}:${request.from.toLowerCase()}`;
};

/**
 * Whether a function has a rule: on its definition, or by `Call.rule`. One that has none is
 * read past the cache, except at a block hash (decision 24).
 */
export const hasRule = (configuration: Configuration, fn: Fn.Any): boolean => {
  const rules: Rules = fn[TypeId].rules;
  return rules.cache !== undefined || configuration.functions.has(rules);
};

/** The rule a function has in a program, from the program's rule, its definition, then the defaults. */
export const ruleOf = (configuration: Configuration, fn: Fn.Any) => {
  const own: FunctionCaching<never, never> | false | undefined = configuration.functions.get(
    fn[TypeId].rules,
  );
  const defined = (fn[TypeId].rules as Rules).cache;
  const said = own === false ? undefined : own;
  return {
    timeToLive: (said?.timeToLive ?? defined?.timeToLive) as TimeToLive | undefined,
    capacity: said?.capacity ?? defined?.capacity ?? configuration.capacity ?? 1000,
    // nothing kept, in memory or in the store: still shared on its way
    off: configuration.off || own === false,
    shared: said?.shared ?? configuration.shared ?? true,
    store: said?.store !== false,
  };
};

/** The rule's time for an answer the store is written with. */
const timeOf = (rule: TimeToLive | undefined) => (value: unknown) =>
  Duration.fromInputUnsafe(ruled(rule, Exit.succeed(value)));

/**
 * Makes the memory of a function. Its cache is made in a fiber of its own, with no context, so
 * that the context of the read that made it reaches no later lookup.
 */
const make = (configuration: Configuration, fn: Fn.Any, chainId: number | undefined): Memory => {
  const rule = ruleOf(configuration, fn);
  const { timeToLive } = rule;
  const blockless = isForever(timeToLive);
  const never = rule.off || rule.capacity <= 0;
  // a store for a shared memory whose rule can keep an answer (decisions 12 and 21)
  const stores =
    chainId !== undefined &&
    !rule.off &&
    rule.store &&
    timeToLive !== undefined &&
    (typeof timeToLive === "function" || !Duration.isZero(Duration.fromInputUnsafe(timeToLive)));
  // a revert as the function of the reader that ran the lookup decodes it, for a rule that
  // looks at it: read by `timeToLive`, which Effect calls as the lookup ends
  const decoded = new Map<string, unknown>();

  const serve = (pending: Pending, keep: Configuration["keep"]) => {
    const { key, fn: read, request, sink } = pending;
    const answered = sink(request);
    const node =
      typeof timeToLive === "function"
        ? Effect.tapError(answered, (error) =>
            Effect.sync(() => {
              if (error._tag === "RevertUnknown")
                decoded.set(key, revertOf(read[TypeId].errors, error.data));
            }),
          )
        : answered;
    const decode = (bytes: Hex.Hex) => decodeOutput(read, bytes, request.to);
    return stores && keep !== undefined
      ? keep(`${chainId}:${key}`, !pending.fresh, node, decode, timeOf(timeToLive))
      : Effect.flatMap(node, (bytes) => fromCodec(decode(bytes)));
  };

  const lookup = (key: string): Effect.Effect<unknown, unknown, Node | Reader> =>
    Effect.withFiber((fiber) => {
      const given = fiber.getRef(Pending);
      // only a read of this memory and this key: another lookup's read can be in the context
      const pending = given?.memory === memory && given.key === key ? given : undefined;
      const keep = fiber.getRef(Caching).keep;
      // none: a program's own `Cache.get` on `Call.cacheOf`, which says how to read a key
      return pending === undefined
        ? Effect.flatMap(memory.unasked!(key), (again) => serve(again, keep))
        : serve(pending, keep);
    });

  const made = Cache.makeWith(lookup, {
    // what is on its way counts against the capacity: with none kept, room for it
    capacity: never ? 1000 : rule.capacity,
    requireServicesAt: "lookup",
    timeToLive: (exit, key) => {
      let seen = exit;
      if (decoded.has(key)) {
        seen = Exit.fail(decoded.get(key));
        decoded.delete(key);
      }
      return never || ofNode(exit)
        ? zero
        : // at a block hash, an answer the contract gave holds for good
          Exit.isSuccess(exit) && !blockless && key.startsWith("0x")
          ? Duration.infinity
          : ruled(timeToLive, seen);
    },
  });
  // making a cache is a step that never waits: the fiber has ended when it is returned
  const exit = Effect.runForkWith(Context.empty())(made).pollUnsafe();
  if (exit === undefined || exit._tag !== "Success")
    throw new Error(
      "@ethect/core: Cache.makeWith did not end at once: an Effect version not supported",
    );
  const memory: Memory = { cache: exit.value, fn, blockless, unasked: undefined };
  return memory;
};

/** The map at a key of a registry, made empty at its first use. */
const within = <K>(
  outer: {
    get(key: K): WeakMap<object, Memory> | undefined;
    set(key: K, value: WeakMap<object, Memory>): unknown;
  },
  key: K,
): WeakMap<object, Memory> => {
  let inner = outer.get(key);
  if (inner === undefined) outer.set(key, (inner = new WeakMap()));
  return inner;
};

/**
 * The memory of a function for a transport: shared by chain when the program says so and the
 * transport was given for one, else the transport's own. Made at its first read, and held as
 * long as the rules object of the function (decision 28).
 */
export const memoryOf = (
  configuration: Configuration,
  transport: Node["Service"],
  fn: Fn.Any,
): Memory => {
  const rules = fn[TypeId].rules;
  const { byTransport, byChain } = configuration.registry;
  const mine = within(byTransport, transport);
  let memory = mine.get(rules);
  if (memory === undefined) {
    const chainId = ruleOf(configuration, fn).shared ? chainOf(transport)?.id : undefined;
    const onChain = chainId === undefined ? undefined : within(byChain, chainId);
    memory = onChain?.get(rules) ?? make(configuration, fn, chainId);
    onChain?.set(rules, memory);
    mine.set(rules, memory);
  }
  return memory;
};
