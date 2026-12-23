/**
 * The errors to read a revert with. A call may revert with an error of a contract it calls, which
 * another call declares, so they are all read. Those of the call that reverted come first, when it
 * is known: two contracts may each have their own class for an error of one signature.
 */
import * as Err from "../contract/Err.ts";
import type { Calls, Constructors } from "../internal/calls.ts";

/** The errors a revert may be, given the call that reverted when it is known. */
export type Declared = (call: number | undefined) => Constructors;

/** The errors the calls of one signature declare. */
export const declaredBy =
  (calls: Calls): Declared =>
  (call) =>
    Err.of(call === undefined ? calls : [...calls.slice(call, call + 1), ...calls]);
