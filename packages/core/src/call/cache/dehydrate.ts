/**
 * What a server's memories hold, as plain data a browser takes: `Call.dehydrate`, everything
 * kept by a rule, and `Call.recorded`, what one effect read. Each answer is encoded back to
 * bytes here alone, and sent only when they decode back to it: a browser that only hydrates
 * ships none of it.
 *
 * ```text
 * the walk       the memories sent, entries kept and unexpired
 * left out       a read on its way, a kept revert, at a block hash (Call.dehydrate only), a
 *                memory not shared by chain, Fn.firstOf, a value that does not encode back
 *                to itself, or whose encoding throws
 * an entry       <chain id>:<key>: { answer: the bytes as hex, at: when its node was asked,
 *                until: expiresAt, if any }
 * one key twice  a function and its twin by Fn.rules: the earlier end wins
 * ```
 */
import { Clock, type Cache, Effect, Equal, MutableHashMap, Option, Result } from "effect";
import { encodeParameters } from "../../abi/codec/parameters.ts";
import { decodeOutput, type Outputs, TypeId } from "../../contract/internal/function.ts";
import * as Hex from "../../primitives/Hex.ts";
import { Options } from "../read.ts";
import { ages, Caching, type Dehydrated, type Memory, type Note } from "./configuration.ts";

/**
 * The bytes a value could have been decoded from, by its function's outputs: as its types
 * encode it, and for an `Option` that `Fn.optional` may have made (its outputs say how they
 * decode), `None` as `0x` and `Some(v)` as `v` would be, nested as it is found. Which one is
 * right is known only by decoding them back. One whose encoding throws gives nothing.
 */
const encodedBack = (outputs: Outputs, value: unknown, optional: boolean): Array<Hex.Hex> => {
  const each: Array<Hex.Hex> = [];
  if (optional && Option.isOption(value)) {
    if (Option.isNone(value)) each.push("0x");
    else each.push(...encodedBack(outputs, value.value, true));
  }
  try {
    const { types } = outputs;
    // several values are an object by name, in the order of the outputs; none is `0x`
    const bytes = encodeParameters(types, types.length === 1 ? [value] : Object.values(value ?? 0));
    if (Result.isSuccess(bytes)) each.push(Hex.fromBytes(bytes.success));
  } catch {
    // a type of the program's own that encodes one way only
  }
  return each;
};

/**
 * Puts the answer a memory keeps under `key` in `into`, when it is kept, unexpired, and bytes
 * decode back to it. Under a key already there, the earlier end wins, and an end over none.
 */
const put = (
  into: Record<string, Dehydrated[string]>,
  memory: Memory,
  key: string,
  now: number,
) => {
  const found = MutableHashMap.get(memory.cache.map, key);
  if (Option.isNone(found)) return;
  const { expiresAt, fiber } = found.value as Cache.Entry<unknown, unknown>;
  if (expiresAt !== undefined && expiresAt <= now) return;
  // a read on its way has no exit yet, and a kept revert is a failure
  const exit = fiber.pollUnsafe();
  if (exit?._tag !== "Success") return;
  const { fn } = memory;
  const { outputs } = fn[TypeId];
  const answer = encodedBack(outputs, exit.value, outputs.decode !== undefined).find((bytes) => {
    try {
      const back = decodeOutput(fn, bytes);
      return Result.isSuccess(back) && Equal.equals(back.success, exit.value);
    } catch {
      return false;
    }
  });
  if (answer === undefined) return;
  const at = ages.get(fiber)?.at;
  const where = `${memory.chainId}:${key}`;
  const before = into[where];
  if (
    before === undefined ||
    (expiresAt !== undefined && (before.until === undefined || expiresAt < before.until))
  )
    into[where] = {
      answer,
      // none for an answer the program set
      ...(at !== undefined && { at }),
      ...(expiresAt !== undefined && { until: expiresAt }),
    };
};

/**
 * Collects everything the memories of the program hold by a rule, on every chain, as one value that
 * `Call.hydrate` takes in a browser: an answer kept by the standard's rules, as `Erc20.decimals`,
 * or by the program's. It walks the memories of the `Call.caching` in context, else of the process:
 * on a server, what every request read. Send it for what every visitor may see, the tokens'
 * metadata or what a build read, and `Call.recorded` for one visitor's render.
 *
 * Each entry holds its answer encoded back to bytes, as hex, so a bigint never travels: the
 * bytes the contract answered, except through an `Abi.oneOf` read by a type that is not its
 * first. An answer is sent only when those bytes decode back to it with its function: a browser
 * decodes an entry with whatever definition reads its key, so both sides read with the same
 * definitions. Each entry holds when its node was asked and when the answer ends, in the clock's
 * milliseconds, the end absent for never. A function and its twin by `Fn.rules` share a key: the earlier end is sent.
 *
 * Left out: an answer at a block hash, as a store leaves it (`Call.recorded` gives those), a kept
 * revert, a read on its way, an answer under `Call.caching({ shared: false })` or of a transport
 * given for no chain or for a `local` chain as anvil, the answers of `Fn.firstOf`, an entry
 * hydrated that no read took yet, and a value that does not come back the same: one whose encoding
 * throws, as a one-way `Abi.map`'s, or one an `Abi.oneOf` holds that its first type does not
 * encode, as a number in `Abi.oneOf(Abi.string, Abi.uint256)`. The same is by `Equal.equals`: a
 * value holding a function made at each decode, or compared by reference (`Equal.byReference`), is
 * never sent. A function the program keeps out of the store, `Call.rule(fn, { store: false })`, is
 * in it. What is sent is what the memories hold, and a memory holds 1,000 answers of its function
 * by default: a build reading the symbols of 2,000 tokens sends 1,000 of them, unless `capacity` is
 * raised, by `Call.caching`, `Call.rule` or the definition's `cache`. Where there is no `WeakRef`,
 * no memory is walked: it gives nothing. It never fails, and never dies for a value.
 *
 * ```ts
 * const metadata = yield* Effect.forEach(tokens, (token) => Erc20(token).symbol())
 * return { metadata, cache: yield* Call.dehydrate }
 * ```
 *
 * ```text
 * service   none: the memories of the Call.caching in context, else of the process
 * RPC       none
 * ```
 */
export const dehydrate: Effect.Effect<Dehydrated> = Effect.withFiber((fiber) => {
  const { registry } = fiber.getRef(Caching);
  const now = fiber.getRef(Clock.Clock).currentTimeMillisUnsafe();
  const dehydrated: Record<string, Dehydrated[string]> = {};
  for (const ref of registry.kept) {
    const memory = ref.deref();
    // a memory freed with its function
    if (memory === undefined) registry.kept.delete(ref);
    else {
      for (const [key] of memory.cache.map) {
        // at a block hash: what Call.recorded gives
        if (memory.blockless || !key.startsWith("0x")) put(dehydrated, memory, key, now);
      }
    }
  }
  return Effect.succeed(dehydrated);
});

/**
 * Runs an effect, and gives with its result what its reads asked for and is still kept at its
 * end, as `Call.dehydrate` gives it: the answers that went through a memory, kept, joined or
 * asked, those at a block hash included. A read is noted when it is planned, once by memory and
 * key. Only an answer still kept at the end is sent, so a read that failed gives nothing.
 * Nothing another fiber read. The reads of its
 * children count, those inside `Call.all` too. Inside another `Call.recorded`, what it records
 * is the outer's too. A failure of the effect is its failure, and a value it cannot send never
 * is. Left out as by `Call.dehydrate`, except at a block hash: a read past the cache, a memory
 * not shared by chain, `Fn.firstOf`. It walks no memory: it is whole where there is no
 * `WeakRef`.
 *
 * For one render: answers about a visitor, whose address is in their key, or a page read at
 * one block hash, which a browser then reads at that hash asking nothing.
 *
 * ```ts
 * const [cache, html] = yield* card(token, spender).pipe(Call.recorded)
 * ```
 *
 * ```text
 * service   what the effect needs
 * RPC       what the effect sends
 * ```
 */
export const recorded = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<[dehydrated: Dehydrated, result: A], E, R> =>
  Effect.withFiber((fiber) => {
    const options = fiber.getRef(Options);
    const outer = options.note;
    // by memory and key, once
    const noted = new Map<Memory, Set<string>>();
    const note: Note = (memory, key) => {
      if (memory.chainId !== undefined) {
        const keys = noted.get(memory);
        if (keys === undefined) noted.set(memory, new Set([key]));
        else keys.add(key);
      }
      outer?.(memory, key);
    };
    const clock = fiber.getRef(Clock.Clock);
    return Effect.map(
      Effect.provideService(effect, Options, { ...options, note }),
      (result): [Dehydrated, A] => {
        const now = clock.currentTimeMillisUnsafe();
        const dehydrated: Record<string, Dehydrated[string]> = {};
        for (const [memory, keys] of noted)
          for (const key of keys) put(dehydrated, memory, key, now);
        return [dehydrated, result];
      },
    );
  });
