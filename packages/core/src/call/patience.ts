/** The time a read gives its node. */
import { Context, Equal } from "effect";
import { Retries } from "../transport/retries.ts";
import { Timeout } from "../transport/timeout.ts";

/**
 * How long a read waits for its node, and how it is asked again: the same for all who share a
 * request.
 */
export const patienceOf = (context: Context.Context<never>) =>
  [Context.getOrUndefined(context, Timeout), Context.get(context, Retries)] as const;

/** Whether two reads wait and are asked again alike: most share the very values, and are not walked. */
export const alike = (
  [timeout, retries]: ReturnType<typeof patienceOf>,
  other: ReturnType<typeof patienceOf>,
): boolean =>
  (timeout === other[0] || Equal.equals(timeout, other[0])) &&
  (retries === other[1] || Equal.equals(retries, other[1]));
