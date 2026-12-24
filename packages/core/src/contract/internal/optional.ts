/**
 * A function whose answer may be missing, as EIP-20 says `name`, `symbol` and `decimals` may
 * be: its answer an `Option`. Shipped only by a program that imports `Fn.optional`.
 */
import { Duration, Effect, Exit, Option, Result } from "effect";
import { AbiError } from "../../errors/AbiError.ts";
import type * as Fn from "../Fn.ts";
import type * as Revert from "../Revert.ts";
import { define } from "./define.ts";
import { type Ask, asked, decodeOutput, encodeOutput, type Rules, TypeId } from "./function.ts";

/** Whether a failure is a revert with no data: what a contract without the function gives. */
const isEmpty = (error: unknown): boolean =>
  (error as Revert.Unknown | undefined)?._tag === "RevertUnknown" &&
  (error as Revert.Unknown).data === "0x";

/**
 * The same function, its answer an `Option`: `None` when the contract reverts with no data or
 * answers no bytes, as an address with no such function does, or one with no code yet; else
 * `Some` of what it answered. A revert with data is still a failure, the function's.
 *
 * A function of its own, with the rules of `fn` in a rules object of its own: its answers are
 * kept apart from those of `fn`. A duration keeps a `Some`, never a `None`: an address with no
 * code yet answers nothing too, and is asked again. At a block hash, a `Some` is kept for good
 * and a `None` follows the rule as at a block number. A rule `(exit) => …` is given the
 * `Option`, and decides for both: `Fn.rules(Fn.optional(Erc20.symbol), { cache: { timeToLive } })`.
 * Kept in a store, a `None` is `0x`.
 *
 * ```ts
 * const symbolOf = Fn.optional(Erc20.symbol)
 * const label = (token: Address.Address) =>
 *   symbolOf().at(token).pipe(Effect.map(Option.getOrElse(() => token)))
 * ```
 *
 * ```text
 * service   none: its call at an address reads as `fn`'s does
 * RPC       none; a read of it: what a read of `fn` sends
 * ```
 */
export const optional = <
  Name extends string,
  Args extends ReadonlyArray<unknown>,
  A,
  E,
  M extends Fn.Reading,
  T,
>(
  fn: Fn.Fn<Name, Args, A, E, M, T>,
): Fn.Fn<Name, Args, Option.Option<A>, E, M, T> => {
  const definition = fn[TypeId];
  // a revert with no data is an answer of no bytes: `None`, which a rule is given
  const ask: Ask = (request, sink, memory) =>
    Effect.catchIf(asked(fn, request, sink, memory), isEmpty, () => Effect.succeed("0x" as const));
  return define(fn.mutability, fn.name, {
    ...definition,
    outputs: {
      ...definition.outputs,
      decode: (data, to) =>
        data === "0x"
          ? Result.succeed(Option.none())
          : Result.map(decodeOutput(fn, data, to), Option.some),
      encode: (answer) => {
        if (!Option.isOption(answer)) {
          return Result.fail(new AbiError({ message: `${fn.name}: Expected an Option` }));
        }
        return Option.isNone(answer) ? Result.succeed("0x") : encodeOutput(fn, answer.value);
      },
    },
    ask,
    // its own: what `fn` said, in an object that is the identity of a memory of its own
    rules: Object.freeze({
      ...definition.rules,
      // a duration keeps a `Some`, never a `None`, at a block hash too; a rule that is a
      // function decides for both
      kept: (rule) =>
        rule === undefined ||
        typeof rule === "function" ||
        // a rule that keeps nothing still asks no store
        Duration.isZero(Duration.fromInputUnsafe(rule))
          ? rule
          : (exit) =>
              Exit.isSuccess(exit) && Option.isSome(exit.value as Option.Option<unknown>)
                ? rule
                : Duration.zero,
    } satisfies Rules),
  }) as never;
};
