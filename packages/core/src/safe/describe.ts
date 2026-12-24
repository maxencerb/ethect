/**
 * What the calls of a transaction are, in the words of the contracts they go to.
 *
 * ```text
 * the contract   one of those given that is at the address of the call, or the Safe itself
 * the function   the one whose selector the calldata starts with
 * the arguments  decoded, then encoded again: a name is said only when the bytes are the same
 * ```
 */
import { Result } from "effect";
import { decodeParameters } from "../abi/codec/parameters.ts";
import type * as Fn from "../contract/Fn.ts";
import { placement } from "../contract/internal/contract.ts";
import { encodeInput, TypeId } from "../contract/internal/function.ts";
import * as Bytes from "../crypto/bytes.ts";
import type * as Hex from "../primitives/Hex.ts";
import { Contract } from "./contract.ts";
import type * as Safe from "./Safe.ts";

/** The arguments of a call to a function, when its bytes are what the function writes for them. */
const argsOf = (fn: Fn.Any, data: Hex.Hex): ReadonlyArray<unknown> | undefined => {
  if (!data.startsWith(fn.selector)) return undefined;
  return Result.getOrUndefined(
    // a function of a type of your own may throw: such a call has no name
    Result.flatMap(
      Result.try(() => {
        const args = Result.getOrUndefined(
          decodeParameters(fn[TypeId].inputs, Bytes.fromDigits(data, 10)),
        );
        const again = args && Result.getOrUndefined(encodeInput(fn, args));
        return again === data ? args : undefined;
      }),
      (args) => (args === undefined ? Result.fail(undefined) : Result.succeed(args)),
    ),
  );
};

/** The calls of a transaction, each with the name and the arguments of its function when known. */
export const describe = (
  { safe, calls }: Pick<Safe.Transaction, "safe" | "calls">,
  contracts: ReadonlyArray<object> = [],
): ReadonlyArray<
  Safe.Action & { readonly name?: string; readonly args?: ReadonlyArray<unknown> }
> => {
  const known = [...contracts, Contract(safe)].map(placement);
  return calls.map((call) => {
    // code run as the Safe is no call of a contract at its address, whatever its data looks like
    if (call.operation === "delegatecall") return call;
    for (const { at, functions } of known) {
      if (at !== call.to) continue;
      for (const [name, fn] of functions) {
        const args = argsOf(fn, call.data);
        if (args !== undefined) return { ...call, name, args };
      }
    }
    return call;
  });
};
