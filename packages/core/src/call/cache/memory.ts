/**
 * The memory of a function: an Effect `Cache` whose lookup is the read, made at the first read
 * of the function on a chain, or on a transport.
 *
 * ```text
 * the key         <block>:<to>:<data>, and :<from> with a sender; no block for "Infinity"
 * a wallet        given for no chain: read past it, unless at a block hash
 * a local chain   anvil: a memory per transport, as under shared: false
 * the lookup      the store, when the rule can keep and the read is not fresh, then the node
 * what is kept    the answer decoded; a revert as the node gave it, which each reader decodes
 *                 with its own function
 * how long        the rule, given the exit: a failure of the node 0; at a block hash an
 *                 answer is kept for good, in memory only. A hash that must be canonical is
 *                 no such block: a reorg changes what the node says
 * ```
 */
import { Cache, Cause, Clock, Context, Duration, Effect, Exit, Fiber } from "effect";
import { fromCodec } from "../../abi/codec/parameters.ts";
import { decode as revertOf } from "../../contract/internal/error.ts";
import { asked, decodeOutput, type Rules, TypeId } from "../../contract/internal/function.ts";
import type * as Err from "../../contract/Err.ts";
import type * as Fn from "../../contract/Fn.ts";
import type * as Revert from "../../contract/Revert.ts";
import { chainOf, moving } from "../../internal/chain.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import { Transport } from "../../transport/service.ts";
import type { Reader, Request } from "../Call.ts";
import { patienceOf } from "../patience.ts";
import { Caching, ends } from "./configuration.ts";
import type { Configuration, Memory, Pending as Asked, TimeToLive } from "./configuration.ts";

type Node = Transport;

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
  return failed === undefined || isOfNode(failed.error);
};

/** Whether a failure is the node's. */
export const isOfNode = (error: unknown): boolean => {
  const tag = (error as { readonly _tag?: unknown } | undefined)?._tag;
  return tag === "RpcError" || tag === "TransportError";
};

/** Who asks a node: which one, through its transport, and how long it is waited for. */
export interface Asker {
  readonly transport: Node["Service"];
  readonly patience: ReturnType<typeof patienceOf>;
}

/** Who a fiber asks. */
export const askerOf = (fiber: Fiber.Fiber<unknown, unknown>): Asker => ({
  transport: Context.getUnsafe(fiber.context as Context.Context<Node>, Transport),
  patience: patienceOf(fiber.context),
});

/** Who asked the node a failure came from: others may have waited for it. */
export const under = new WeakMap<object, Asker>();

/** Whether a contract asked for an offchain lookup that has no answer: the next read asks again. */
const unanswered = (exit: Exit.Exit<unknown, unknown>): boolean => {
  if (Exit.isSuccess(exit)) return false;
  const failed = exit.cause.reasons.find(Cause.isFailReason)?.error as Revert.Unknown | undefined;
  return failed?._tag === "RevertUnknown" && failed.cause !== undefined;
};

/** The block of a key: a tag as its word, a number in decimal, a hash as the hash. */
const blockKey = (block: BlockId.BlockId): string =>
  typeof block === "string"
    ? block
    : typeof block === "bigint"
      ? block.toString()
      : "blockHash" in block
        ? // a hash the node must find on the canonical chain is a key of its own
          `${block.blockHash.toLowerCase()}${block.requireCanonical === true ? "!" : ""}`
        : block.blockNumber.toString();

/**
 * Whether what is read at a block can never change: a block named by its hash. Asked to be on the
 * canonical chain too, the node says no after a reorg: such an answer holds as the rule says, as
 * at a number.
 */
export const isSettled = (block: BlockId.BlockId | undefined): boolean =>
  typeof block === "object" && "blockHash" in block && block.requireCanonical !== true;

/** Whether a key which has a block is at a settled one: a hash, 66 characters, with no `!`. */
const atSettled = (key: string): boolean => key.startsWith("0x") && key[66] !== "!";

/** The key of a request in the memory of its function. */
export const keyOf = (blockless: boolean, request: Request): string => {
  const at = `${request.to!.toLowerCase()}:${request.data}`;
  const key = blockless ? at : `${blockKey(request.block)}:${at}`;
  return request.from === undefined ? key : `${key}:${request.from.toLowerCase()}`;
};

/**
 * Whether a read of a function goes through its memory: the program keeps something for it
 * (not `Call.caching(false)`, not `Call.rule(fn, false)`), and it has a rule, on
 * its definition or by `Call.rule`, or reads at a block hash.
 */
export const cached = (configuration: Configuration, fn: Fn.Any, atHash: boolean): boolean => {
  const rules: Rules = fn[TypeId].rules;
  const own = configuration.functions.get(rules);
  return (
    !configuration.off &&
    own !== false &&
    (atHash || own !== undefined || rules.cache !== undefined)
  );
};

/**
 * The rule a function has in a program, from the program's rule, its definition, then the defaults.
 */
export const ruleOf = (configuration: Configuration, fn: Fn.Any) => {
  const rules: Rules = fn[TypeId].rules;
  const own = configuration.functions.get(rules);
  const defined = rules.cache;
  const said = own === false ? undefined : own;
  const mine = said?.timeToLive !== undefined;
  return {
    timeToLive: (mine ? said.timeToLive : defined?.timeToLive) as TimeToLive | undefined,
    // the errors of the function the rule was written on: a revert it is given is theirs
    errors: (mine ? said.errors : rules.errors) ?? [],
    capacity: said?.capacity ?? defined?.capacity ?? configuration.capacity ?? 1000,
    shared: said?.shared ?? configuration.shared ?? true,
    // a memory that stands alone, as `Fn.firstOf`'s, is in no store whatever the program says
    store: said?.store !== false && rules.store !== false,
  };
};

/** The exit a function rule is given: a revert decoded with the errors of its function. */
const decodedWith = (
  errors: ReadonlyArray<Err.Any>,
  exit: Exit.Exit<unknown, unknown>,
): Exit.Exit<unknown, unknown> => {
  if (Exit.isSuccess(exit)) return exit;
  const failed = exit.cause.reasons.find(Cause.isFailReason)?.error as Revert.Unknown | undefined;
  return failed?._tag === "RevertUnknown" ? Exit.fail(revertOf(errors, failed.data)) : exit;
};

/**
 * Makes the memory of a function. Its cache is made in a fiber of its own, with no context, so
 * that the context of the read that made it reaches no later lookup. Making it never waits: a
 * version of Effect where it did would make the read die with a message that says so, the
 * fiber of the making interrupted. A read, a `Call.all` and `Call.cacheOf` die; none throws.
 */
const make = (
  configuration: Configuration,
  fn: Fn.Any,
  rule: ReturnType<typeof ruleOf>,
  chainId: number | undefined,
  wallet: boolean,
): Memory => {
  // a memory that stands alone, as `Fn.firstOf`'s: its key is its first function's, and its
  // answer can be another's. It is never sent either, where the program's `store: false` is
  // about the store alone. `kept`: how the function keeps its answers, as `Fn.optional` keeps
  // no `None` by a duration
  const { store, kept } = fn[TypeId].rules;
  // a wallet given for no chain keeps nothing by a rule, `Cache.set` by a program neither: its
  // next answer can be of another chain, at the same key
  const said = wallet ? undefined : rule.timeToLive;
  const blockless = isForever(said);
  const timeToLive = kept?.(said) ?? said;
  // at a block hash, an answer the contract gave holds for good, as the function keeps it
  const atHash = kept?.("Infinity") ?? "Infinity";
  const never = rule.capacity <= 0;

  const serve = (
    pending: Pending,
    keep: Configuration["keep"],
    fiber: Fiber.Fiber<unknown, unknown>,
  ) => {
    const { key, fn: read, request, sink } = pending;
    // asked as it is, or as its function says (`Fn.optional`, `Fn.firstOf`), through this memory
    // a wallet given for no chain: nothing remembered of what answered on the chain before; a
    // capacity of 0: nothing remembered at all
    const node = asked(read, request, sink, wallet || never ? undefined : memory);
    const decode = (bytes: Hex.Hex) => decodeOutput(read, bytes, request.to);
    // what was hydrated, for a memory that is sent; then a store for a shared memory, unless
    // the program's rule says none; `keep` asks whether the rule can keep an answer
    return (
      configuration.registry.hydrated?.take(memory, pending, decode, fiber) ||
      (chainId !== undefined &&
        rule.store &&
        keep?.(`${chainId}:${key}`, !pending.fresh, node, decode, timeToLive)) ||
      Effect.flatMap(node, (bytes) => fromCodec(decode(bytes)))
    );
  };

  const lookup = (key: string): Effect.Effect<unknown, unknown, Node | Reader> =>
    Effect.withFiber((fiber) => {
      const given = fiber.getRef(Pending);
      // only a read of this memory and this key: another lookup's read can be in the context
      const pending = given?.memory === memory && given.key === key ? given : undefined;
      const keep = fiber.getRef(Caching).keep;
      // none: a program's own `Cache.get` on `Call.cacheOf`, which says how to read a key
      const served =
        pending === undefined
          ? Effect.flatMap(memory.unasked!(key), (again) => serve(again, keep, fiber))
          : serve(pending, keep, fiber);
      return Effect.mapError(served, (error) => {
        under.set(error as object, askerOf(fiber));
        return error;
      });
    });

  const lasting = (exit: Exit.Exit<unknown, unknown>, key: string): Duration.Input =>
    never || ofNode(exit) || unanswered(exit)
      ? zero
      : // a revert, or what the function keeps by no duration, gives `zero` itself
        !blockless && atSettled(key) && ruled(atHash, exit) !== zero
        ? Duration.infinity
        : ruled(
            timeToLive,
            typeof timeToLive === "function" ? decodedWith(rule.errors, exit) : exit,
          );

  const made = Cache.makeWith(lookup, {
    // what is on its way counts against the capacity: with none kept, room for it
    capacity: never ? 1000 : rule.capacity,
    requireServicesAt: "lookup",
    // asked in the fiber of the lookup, or of `Cache.set`
    timeToLive: (exit, key) => {
      const fiber = Fiber.getCurrent()!;
      const until = ends.get(fiber);
      const time = lasting(exit, key);
      // an answer that was older than the lookup ends no later than it says
      return until === undefined
        ? time
        : Duration.min(
            Duration.fromInputUnsafe(time),
            Duration.millis(until - fiber.getRef(Clock.Clock).currentTimeMillisUnsafe()),
          );
    },
  });
  // in a fiber of its own with no context: `Cache.makeWith` keeps the context it is made in,
  // and gives it to every lookup (`Effect.runSync` would add its scheduler of one step)
  const making = Effect.runForkWith(Context.empty())(made);
  const exit = making.pollUnsafe();
  if (exit?._tag !== "Success") {
    // a making that waits is not left running
    making.interruptUnsafe();
    throw new Error(
      "@ethect/core: Cache.makeWith did not end at once: an Effect version not supported",
    );
  }
  const sent = store === false ? undefined : chainId;
  const memory: Memory = { cache: exit.value, fn, blockless, chainId: sent, unasked: undefined };
  // what `Call.dehydrate` walks and `Call.hydrate` looks in: a memory that is sent, where
  // there is a `WeakRef`. At each power of two, the refs whose memory is gone leave
  if (sent !== undefined && typeof WeakRef === "function") {
    const { kept } = configuration.registry;
    kept.add(new WeakRef(memory));
    if (!(kept.size & (kept.size - 1))) for (const ref of kept) if (!ref.deref()) kept.delete(ref);
  }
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
 * transport was given for one that is not local, else the transport's own. Made at its first
 * read, and held as long as the rules object of the function.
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
    const chain = chainOf(transport);
    // a local chain, as anvil, names every node started under its id: the transport's own
    const rule = ruleOf(configuration, fn);
    const chainId = rule.shared && !chain?.local ? chain?.id : undefined;
    const onChain = chainId === undefined ? undefined : within(byChain, chainId);
    memory = onChain?.get(rules) ?? make(configuration, fn, rule, chainId, moving(transport));
    onChain?.set(rules, memory);
    mine.set(rules, memory);
  }
  return memory;
};
