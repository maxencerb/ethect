/**
 * What a server's memories hold, as plain data a browser takes: `Call.dehydrate`, everything
 * kept by a rule, and `Call.recorded`, what one effect read. Each answer is encoded back to the
 * bytes the contract answered, here alone: a browser that only hydrates ships none of it.
 *
 * ```text
 * the walk       the memories sent and with a rule of their own, entries kept and unexpired
 * left out       a read on its way, a kept revert, at a block hash (Call.dehydrate only), a
 *                memory not shared by chain, Fn.firstOf, a value that does not encode
 * an entry       <chain id>:<key>: { answer: the bytes as hex, until: expiresAt, if any }
 * ```
 */
import { Clock, type Cache, Effect, MutableHashMap, Option, Result } from "effect";
import { encodeParameters } from "../../abi/codec/parameters.ts";
import { type Outputs, TypeId } from "../../contract/internal/function.ts";
import * as Hex from "../../primitives/Hex.ts";
import { Options } from "../read.ts";
import { Caching, type Dehydrated, type Memory, type Note } from "./configuration.ts";

/**
 * A value back to the bytes its function's outputs decode it from, or `undefined` when it does
 * not encode. An `Option`, as `Fn.optional` gives it (its outputs say how they decode): `None`
 * is `0x`, `Some(v)` is `v` encoded, nested as it is found.
 */
const encodedBack = (outputs: Outputs, value: unknown, optional: boolean): Hex.Hex | undefined => {
  if (optional && Option.isOption(value)) {
    return Option.isNone(value) ? "0x" : encodedBack(outputs, value.value, true);
  }
  const { types, refused } = outputs;
  if (refused !== undefined || types.length === 0) return undefined;
  // several values are an object by name, in the order of the outputs
  const values = types.length === 1 ? [value] : Object.values(value as object);
  const bytes = encodeParameters(types, values);
  return Result.isSuccess(bytes) ? Hex.fromBytes(bytes.success) : undefined;
};

/** Puts the answer a memory keeps under `key` in `into`, when it is kept, unexpired and encodes. */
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
  const { outputs } = memory.fn[TypeId];
  const answer = encodedBack(outputs, exit.value, outputs.decode !== undefined);
  if (answer === undefined) return;
  into[`${memory.chainId}:${key}`] =
    expiresAt === undefined ? { answer } : { answer, until: expiresAt };
};

/**
 * Everything the memories of the program hold by a rule, on every chain, as one value that
 * `Call.hydrate` takes in a browser: an answer kept by the standard's rules, as `Erc20.decimals`,
 * or by the program's. Each entry holds the bytes the contract answered, as hex, so a bigint
 * never travels, and when the answer ends, in the clock's milliseconds.
 *
 * Left out: an answer at a block hash, as a store leaves it (`Call.recorded` gives those), a
 * kept revert, a read on its way, an answer under `Call.caching({ shared: false })` or of a
 * transport given for no chain, the answers of `Fn.firstOf`, an entry hydrated that no read took
 * yet, and a value its function's outputs do not encode: one an `Abi.oneOf` holds that its first
 * type does not encode, as a number in `Abi.oneOf(Abi.string, Abi.uint256)`. A function the
 * program keeps out of the store, `Call.rule(fn, { store: false })`, is in it.
 *
 * ```ts
 * const html = yield* render
 * return { html, cache: yield* Call.dehydrate }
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
 * key, so a read that failed gives nothing. Nothing another fiber read. The reads of its
 * children count, those inside `Call.all` too. Inside another `Call.recorded`, what it records
 * is the outer's too. A failure of the effect is its failure. Left out as by `Call.dehydrate`, except at a block hash: a read past the cache, a memory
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
