/**
 * What the message of a revert says and no field of it holds: whether the call was alone. It is
 * held beside the failure, so the failure keeps its fields. One read back from JSON has lost it,
 * and its message gives the place of the call.
 */
import { callAt } from "./place.ts";

const alone = new WeakSet<object>();

/** Says that a call had no other beside it: the message gives no place. */
export const lone = <E extends object>(error: E, is: boolean): E => {
  if (is) alone.add(error);
  return error;
};

export const isLone = (error: object): boolean => alone.has(error);

/** Which call a failure is of, when only its index is known, to open a sentence. */
export const which = (error: { readonly call?: number | undefined }): string => {
  if (isLone(error)) return "The call";
  return error.call === undefined ? "A call" : callAt(error.call);
};
