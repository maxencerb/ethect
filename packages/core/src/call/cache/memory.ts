/**
 * The memory of a function: an Effect `Cache` whose lookup is the read, made at the first read
 * of the function on a chain, or on a transport.
 *
 * ```text
 * the key         <block>:<to>:<data>, and :<from> with a sender; no block for "Infinity"
 * the lookup      the store, when the program gave one and the read is not fresh, then the node
 * how long        the rule, given the exit: a failure of the node 0; at a block hash an
 *                 answer is kept for good, in memory only
 * ```
 */
import { Cache, Context, Duration, Effect, Exit } from "effect";
import { fromCodec } from "../../abi/codec/parameters.ts";
import { decode as revertOf } from "../../contract/internal/error.ts";
import { decodeOutput, type Rules, TypeId } from "../../contract/internal/function.ts";
import type * as Fn from "../../contract/Fn.ts";
import type * as Revert from "../../contract/Revert.ts";
import { chainOf } from "../../internal/chain.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import type { Transport as Node } from "../../transport/service.ts";
import type { Request } from "../Call.ts";
import type { Reader } from "../Call.ts";
import type {
  Configuration,
  FunctionCaching,
  Memory,
  Pending as Asked,
  Sink,
  TimeToLive,
} from "./configuration.ts";

export type { Sink } from "./configuration.ts";
/** The read a lookup serves. */
export type Pending = Asked;

/** The reads of a `Call.all`, by the cache of their memory and their key. */
export type Pendings = Map<Memory["cache"], Map<string, Pending>>;

/**
 * What the lookups inside an effect serve, given around `Cache.get`: one read, or those of a
 * `Call.all`, given once around all of them.
 */
export const Pending: Context.Reference<Pending | Pendings | undefined> = Context.Reference<
  Pending | Pendings | undefined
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

/** The bytes a request answered, or the error the function reverted with. */
const asked = (fn: Fn.Any, request: Request, sink: Sink): Effect.Effect<Hex.Hex, unknown, Node> =>
  Effect.catchTag(sink(request), "RevertUnknown", (revert: Revert.Unknown) =>
    Effect.fail(revertOf(fn[TypeId].errors, revert.data)),
  );

/** The rule a function has in a program, from the program's rule, its definition, then the defaults. */
export const ruleOf = (configuration: Configuration, fn: Fn.Any) => {
  const own: FunctionCaching<any, any> | false | undefined = configuration.functions.get(
    fn[TypeId].rules,
  );
  const defined = (fn[TypeId].rules as Rules).cache;
  const off = configuration.off || own === false;
  const said = own === false ? undefined : own;
  const capacity = said?.capacity ?? defined?.capacity ?? configuration.capacity ?? 1000;
  return {
    timeToLive: (said?.timeToLive ?? defined?.timeToLive) as TimeToLive | undefined,
    capacity,
    // nothing kept in memory: still shared on its way
    never: off || capacity <= 0,
    shared: said?.shared ?? configuration.shared ?? true,
    keep: off || said?.store === false ? undefined : configuration.keep,
  };
};

/**
 * Makes the memory of a function. Its cache is made in a fiber of its own, with no context, so
 * that the context of the read that made it reaches no later lookup.
 */
const make = (configuration: Configuration, fn: Fn.Any, chainId: number | undefined): Memory => {
  const rule = ruleOf(configuration, fn);
  const blockless = isForever(rule.timeToLive);
  // a store is the shared memory's alone
  const keep = chainId === undefined ? undefined : rule.keep;

  const serve = (key: string, { fn: read, request, sink, fresh }: Pending) => {
    const node = asked(read, request, sink);
    const decode = (bytes: Hex.Hex) => decodeOutput(read, bytes, request.to);
    return keep === undefined
      ? Effect.flatMap(node, (bytes) => fromCodec(decode(bytes)))
      : keep(`${chainId}:${key}`, {
          stored: !fresh,
          node,
          decode,
          timeToLive: (value) =>
            Duration.fromInputUnsafe(ruled(rule.timeToLive, Exit.succeed(value))),
        });
  };

  const lookup = (key: string): Effect.Effect<unknown, unknown, Node | Reader> =>
    Effect.withFiber((fiber) => {
      const given = fiber.getRef(Pending);
      const pending = given instanceof Map ? given.get(cache)?.get(key) : given;
      // none: a program's own `Cache.get` on `Call.cacheOf`, which says how to read a key
      return pending === undefined
        ? Effect.flatMap(memory.unasked!(key), (again) => serve(key, again))
        : serve(key, pending);
    });

  const made = Cache.makeWith(lookup, {
    // what is on its way counts against the capacity: with none kept, room for it
    capacity: rule.never ? 1000 : rule.capacity,
    requireServicesAt: "lookup",
    timeToLive: (exit, key) =>
      rule.never || ofNode(exit)
        ? zero
        : // at a block hash, an answer the contract gave holds for good
          Exit.isSuccess(exit) && !blockless && key.startsWith("0x")
          ? Duration.infinity
          : ruled(rule.timeToLive, exit),
  });
  // making a cache is a step that never waits: the fiber has ended when it is returned
  const cache = (
    Effect.runForkWith(Context.empty())(made).pollUnsafe() as Exit.Success<Memory["cache"], never>
  ).value;
  const memory: Memory = {
    cache,
    fn,
    chainId,
    blockless,
    rule: rule.timeToLive,
    unasked: undefined,
  };
  return memory;
};

/** The map at a key of a registry, made empty at its first use. */
const within = <K>(
  outer: {
    get(key: K): Map<object, Memory> | undefined;
    set(key: K, value: Map<object, Memory>): unknown;
  },
  key: K,
): Map<object, Memory> => {
  let inner = outer.get(key);
  if (inner === undefined) outer.set(key, (inner = new Map()));
  return inner;
};

/**
 * The memory of a function for a transport: shared by chain when the program says so and the
 * transport was given for one, else the transport's own. Made at its first read.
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
