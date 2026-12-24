/** What a transaction carries: its target, its data and its value. */
import type * as Transaction from "../../rpc/shapes/chain/Transaction.ts";
import type { Carried } from "../Tx.ts";

/**
 * What a transaction of the node carries. None when it does not say: a type this library does not
 * know may hold a list of calls in fields of its own, and leave these three out.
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
  return { ...(to !== null && { to }), data: input, value };
};

/** As text. A program may write the hex of its own calls in either case. */
const written = ({ to, data, value }: Carried) => `${to ?? ""}:${data}:${value}`.toLowerCase();

/** Whether two transactions of an account carry the same: one is the other with other fees. */
export const isSame = (one: Carried, other: Carried): boolean => written(one) === written(other);
