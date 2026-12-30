/**
 * The memory of a function: an Effect `Cache` whose lookup is the read, made at the first read
 * of the function on a chain, or on a transport.
 *
 * ```text
 * the key         <block>:<to>:<data>, and :<from> with a sender; no block for "Infinity"
 * a wallet        given for no chain: read past it, unless at a block hash
 * on its way      a read is joined by those of its transport alone. Another transport asks its
 *                 own node aside, and what it answers is kept here all the same
 * a local chain   anvil: a memory per transport, as under shared: false
 * the lookup      the store, when the rule can keep and the read is not fresh, then the node
 * what is kept    the answer decoded; a revert as the node gave it, which each reader decodes
 *                 with its own function
 * how long        the rule, given the exit: a failure of the node 0; at a block hash an
 *                 answer is kept for good, in memory only. A hash that must be canonical is
 *                 no such block: a reorg changes what the node says
 * ```
 */
import {
  Cache,
  Cause,
  Clock,
  Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  MutableHashMap,
  Option,
} from "effect";
import { fromCodec } from "../../abi/codec/parameters.ts";
import { decode as revertOf } from "../../contract/internal/error.ts";
import { asked, decodeOutput, type Rules, TypeId } from "../../contract/internal/function.ts";
import type * as Err from "../../contract/Err.ts";
import type * as Fn from "../../contract/Fn.ts";
import type * as Revert from "../../contract/Revert.ts";
import { chainOf, moving } from "../../internal/chain.ts";
import { nowIn } from "../../internal/now.ts";
import { LATE } from "../../internal/shared.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import { type Kept, Keeping } from "../../transport/keeping.ts";
import { Transport } from "../../transport/service.ts";
import type { Reader, Request } from "../Call.ts";
import { patienceOf } from "../patience.ts";
import { ages, Caching } from "./configuration.ts";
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

/** Whether a rule can keep an answer: there is one, and it is no constant `0`. */
export const keeps = (rule: TimeToLive | undefined): rule is TimeToLive =>
  rule !== undefined &&
  (typeof rule === "function" || !Duration.isZero(Duration.fromInputUnsafe(rule)));

/** The milliseconds a rule keeps an answer for. */
export const lifeOf = (rule: TimeToLive | undefined, value: unknown): number =>
  Duration.toMillis(Duration.fromInputUnsafe(ruled(rule, Exit.succeed(value))));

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

/** The time a failure of a node was given: another read of its transport may have waited for it. */
export const under = new WeakMap<object, ReturnType<typeof patienceOf>>();

/**
 * The transport each lookup asks, as a read of another one does not wait for it, and since when, in
 * milliseconds of `now.ts`: a date that is set back would keep a read that is late young.
 */
const asking = new WeakMap<
  Fiber.Fiber<unknown, unknown>,
  { readonly transport: Node["Service"]; readonly since: number }
>();

/** The lookups whose answer nobody could say the chain of: it is given, and not kept. */
const doubted = new WeakSet<Fiber.Fiber<unknown, unknown>>();

/** The transport a fiber reads with. */
export const transportOf = (fiber: Fiber.Fiber<unknown, unknown>): Node["Service"] =>
  Context.getUnsafe(fiber.context as Context.Context<Node>, Transport);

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
const atSettled = (key: string): boolean => key.startsWith("0x") && key[66] === ":";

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

type Reads = Cache.Cache<string, unknown, unknown, Node | Reader>;

/**
 * Makes a cache in a fiber of its own, with no context: `Cache.makeWith` keeps the context it is
 * made in, and gives it to every lookup (`Effect.runSync` would add its scheduler of one step).
 * Making it never waits: a version of Effect where it did would make the read die with a message
 * that says so, the fiber of the making interrupted. A read, a `Call.all` and `Call.cacheOf` die;
 * none throws.
 */
const cacheWith = (
  lookup: Reads["lookup"],
  options: {
    readonly capacity: number;
    readonly timeToLive: (exit: Exit.Exit<unknown, unknown>, key: string) => Duration.Input;
  },
): Reads => {
  const making = Effect.runForkWith(Context.empty())(
    Cache.makeWith(lookup, { ...options, requireServicesAt: "lookup" }),
  );
  const exit = making.pollUnsafe();
  if (exit?._tag !== "Success") {
    // a making that waits is not left running
    making.interruptUnsafe();
    throw new Error(
      "@ethect/core: Cache.makeWith did not end at once: an Effect version not supported",
    );
  }
  return exit.value;
};

/** Makes the memory of a function. */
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
  const mayKeep = keeps(timeToLive);

  const serve = (
    pending: Pending,
    keep: Configuration["keep"],
    fiber: Fiber.Fiber<unknown, unknown>,
  ) => {
    const { fn: read, request, sink } = pending;
    // asked as it is, or as its function says (`Fn.optional`, `Fn.firstOf`), through this memory
    // a wallet given for no chain: nothing remembered of what answered on the chain before; a
    // capacity of 0: nothing remembered at all
    const node = asked(read, request, sink, wallet || never ? undefined : memory);
    const decode = (bytes: Hex.Hex) => decodeOutput(read, bytes, request.to);
    // what was hydrated, for a memory that is sent; then a store for a shared memory, unless
    // the program's rule says none; `keep` asks whether the rule can keep an answer
    return (
      configuration.registry.hydrated?.take(
        memory,
        pending,
        decode,
        !blockless && atSettled(pending.key) ? atHash : timeToLive,
        fiber,
      ) ||
      (chainId !== undefined && rule.store && keep?.(pending, node, decode, timeToLive, fiber)) ||
      Effect.flatMap(node, (bytes) => fromCodec(decode(bytes)))
    );
  };

  /** The read under a key in the context of a fiber: another lookup's read can be there. */
  const readIn = (fiber: Fiber.Fiber<unknown, unknown>, key: string): Pending | undefined => {
    const given = fiber.getRef(Pending);
    return given?.memory === memory && given.key === key ? given : undefined;
  };

  const lookup = (key: string): Effect.Effect<unknown, unknown, Node | Reader> =>
    Effect.withFiber((fiber) => {
      const pending = readIn(fiber, key);
      const answered = pending?.answered;
      if (answered !== undefined) {
        ages.set(fiber, ages.get(answered.by)!);
        return answered.exit;
      }
      ages.set(fiber, { at: fiber.getRef(Clock.Clock).currentTimeMillisUnsafe() });
      asking.set(fiber, { transport: transportOf(fiber), since: nowIn(fiber.context) });
      const keep = fiber.getRef(Caching).keep;
      // none: a program's own `Cache.get` on `Call.cacheOf`, which says how to read a key
      const served =
        pending === undefined
          ? Effect.flatMap(memory.unasked!(key), (again) => serve(again, keep, fiber))
          : serve(pending, keep, fiber);
      const kept: Kept = { doubted: false };
      // kept nowhere: with no room, unless there is a store. At a block hash, the answer is of the
      // chain that has the block
      const isSure = !mayKeep || (never && keep === undefined) || (!blockless && atSettled(key));
      return Effect.onExit(
        isSure ? served : Effect.provideService(served, Keeping, kept),
        (exit) => {
          if (kept.doubted) doubted.add(fiber);
          const error = Exit.findErrorOption(exit);
          if (error._tag === "Some") under.set(error.value as object, patienceOf(fiber.context));
          return Effect.void;
        },
      );
    });

  const lasting = (exit: Exit.Exit<unknown, unknown>, key: string): Duration.Input =>
    never || ofNode(exit) || unanswered(exit) || doubted.has(Fiber.getCurrent()!)
      ? zero
      : // a revert, or what the function keeps by no duration, gives `zero` itself
        !blockless && atSettled(key) && ruled(atHash, exit) !== zero
        ? Duration.infinity
        : ruled(
            timeToLive,
            typeof timeToLive === "function" ? decodedWith(rule.errors, exit) : exit,
          );

  // what is on its way counts against the capacity: with none kept, room for it
  const capacity = never ? 1000 : rule.capacity;
  const cache = cacheWith(lookup, {
    capacity,
    // asked in the fiber of the lookup, or of `Cache.set`
    timeToLive: (exit, key) => {
      const fiber = Fiber.getCurrent()!;
      const time = lasting(exit, key);
      const age = ages.get(fiber);
      // set by a program: it counts from now
      if (age === undefined) return time;
      const { at, until = Infinity } = age;
      const end = Math.min(at + Duration.toMillis(Duration.fromInputUnsafe(time)), until);
      return end === Infinity
        ? Duration.infinity
        : Duration.millis(Math.max(0, end - fiber.getRef(Clock.Clock).currentTimeMillisUnsafe()));
    },
  });

  /**
   * A read asked aside, while the one of another transport is on its way. What the contract
   * answered is kept in the memory, unless the key changed hands meanwhile: another answer came
   * after this read began, or the program set or invalidated the key.
   */
  const lookAside = (key: string): Effect.Effect<unknown, unknown, Node | Reader> =>
    Effect.withFiber((fiber) => {
      const before = entryOf(cache, key);
      return Effect.flatMap(Effect.exit(lookup(key)), (exit) => {
        const pending = readIn(fiber, key);
        return pending === undefined ||
          ofNode(exit) ||
          doubted.has(fiber) ||
          entryOf(cache, key) !== before
          ? exit
          : Effect.provideService(Cache.refresh(cache, key), Pending, {
              ...pending,
              answered: { exit, by: fiber },
            });
      });
    });
  let asides = new WeakMap<Node["Service"], Reads>();
  const aside = (transport: Node["Service"]): Reads => {
    let reads = asides.get(transport);
    if (reads === undefined) {
      asides.set(
        transport,
        (reads = cacheWith(lookAside, { capacity: Infinity, timeToLive: () => zero })),
      );
    }
    return reads;
  };
  const forget = (key: string): Effect.Effect<void> =>
    Effect.suspend(() => {
      // one asked aside is joined by nobody from now on
      asides = new WeakMap();
      return Cache.invalidate(cache, key);
    });

  const sent = store === false ? undefined : chainId;
  const memory: Memory = { cache, aside, forget, fn, blockless, chainId: sent, unasked: undefined };
  // what `Call.dehydrate` walks and `Call.hydrate` looks in: a memory that is sent, where
  // there is a `WeakRef`. At each power of two, the refs whose memory is gone leave
  if (sent !== undefined && typeof WeakRef === "function") {
    const { kept } = configuration.registry;
    kept.add(new WeakRef(memory));
    if (!(kept.size & (kept.size - 1))) for (const ref of kept) if (!ref.deref()) kept.delete(ref);
  }
  return memory;
};

/** What a cache holds under a key: an answer, or a read on its way. */
const entryOf = (cache: Reads, key: string): Cache.Entry<unknown, unknown> | undefined =>
  Option.getOrUndefined(MutableHashMap.get(cache.map, key));

/** What is asked under a key now, by which transport and since when. None once it is answered. */
const onItsWay = (cache: Reads, key: string) => {
  const reading = entryOf(cache, key)?.fiber;
  return reading === undefined || reading.pollUnsafe() !== undefined
    ? undefined
    : asking.get(reading);
};

/**
 * The answer of a read: asked again when it is fresh, else kept, or the one of the same read on
 * its way with this transport, or looked up. While another transport is asked, this one is asked
 * aside: a request waits for the node of no other request.
 *
 * A read that is late may never end: a server that runs each request apart, as Cloudflare Workers
 * do, stops what a request asked once it is over, its timers included. It is asked again too.
 */
export const answerOf = ({ memory, key, fresh }: Pending) =>
  Effect.withFiber((fiber: Fiber.Fiber<unknown, unknown>) => {
    if (fresh) return Cache.refresh(memory.cache, key);
    const transport = transportOf(fiber);
    const first = onItsWay(memory.cache, key);
    const isOwn = first === undefined || first.transport === transport;
    const cache = isOwn ? memory.cache : memory.aside(transport);
    const joined = isOwn ? first : onItsWay(cache, key);
    return joined !== undefined && nowIn(fiber.context) - joined.since >= LATE
      ? Cache.refresh(cache, key)
      : Cache.get(cache, key);
  });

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
