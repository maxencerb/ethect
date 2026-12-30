import type * as Contract from "../../contract/Contract.ts";
import { contractOf } from "./contract.ts";
import { declared } from "./item.ts";
import type { FromJson } from "./types.ts";

/**
 * A contract from a JSON ABI: its functions, events and errors, each as the
 * definition one writes by hand.
 *
 * Declared `as const`, the ABI types the contract. Otherwise each item is
 * read when the program runs: the functions take any arguments and return
 * `unknown`, and an item that is not one of an ABI fails where it is used.
 *
 * The types of an ABI read that way cannot tell a read, which is an effect, from a write, which
 * `Tx.send` takes: each function may be either. Its `mutability` tells, when the program runs:
 *
 * ```ts
 * const reads = Object.values(Abi.fromJson(abi)).filter(
 *   (fn) => Fn.isFn(fn) && (fn.mutability === "view" || fn.mutability === "pure"),
 * );
 * ```
 *
 * The call of one is then run as a read: `yield* (fn(...args).at(address) as Call.Read)`.
 *
 * The contract takes an address, as `Contract.make`'s does: `Token(USDC).balanceOf(owner)`
 * is a read at `USDC`, and `Token.balanceOf` the definition. Loose, it has a function under
 * any name there too.
 */
export const fromJson = <const Json extends ReadonlyArray<unknown>>(
  abi: Json,
): Contract.At<FromJson<Json>> =>
  // what is no list holds no item: the types refuse it
  contractOf((Array.isArray(abi) ? abi : []).flatMap((item) => declared(item) ?? [])) as never;
