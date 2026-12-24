/** What a transaction carries, as far as a node says it: its target, its data and its value. */
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Transaction from "../../rpc/shapes/chain/Transaction.ts";

export interface Carried {
  readonly to: Address.Address | null;
  readonly input: Hex.Hex;
  readonly value: bigint;
}

/**
 * What a transaction carries. None when it does not say: a type this library does not know may
 * hold a list of calls in fields of its own, and leave these three out.
 *
 * geth writes them all the same for such a type, as a contract made from no code. It says
 * nothing either, or any two of them would be the same transaction.
 */
export const carriedBy = ({
  type,
  to,
  input,
  value,
}: Transaction.Transaction): Carried | undefined => {
  if (to === undefined || input === undefined || value === undefined) return undefined;
  // a type with no name is its byte
  if (type.startsWith("0x") && to === null && input === "0x") return undefined;
  return { to, input, value };
};
