import type * as Hex from "../../primitives/Hex.ts";
import type { EntryPoint } from "../EntryPoint.ts";
import type { Outcome } from "./logs.ts";

/**
 * What undid the calls of an operation, when that may be its paymaster: it takes its due after
 * them, and the entry point undoes them when it cannot. From 0.7 the entry point logs it. 0.6 logs
 * nothing, as for a call that reverted without data.
 */
export const undoneBy = (
  { version }: EntryPoint,
  { data, paymaster, unpaid }: Outcome,
): { readonly undone: string; readonly data: Hex.Hex } | undefined => {
  if (paymaster === undefined) return undefined;
  if (unpaid !== undefined) {
    return {
      undone: `The calls ran, and were undone: the paymaster ${paymaster} could not take its due after them`,
      data: unpaid,
    };
  }
  if (version !== "0.6" || data !== "0x") return undefined;
  return {
    undone: `The calls were undone. Either one of them reverted without data, or they all ran and the paymaster ${paymaster} could not take its due: look at what the account approved to it`,
    data,
  };
};
