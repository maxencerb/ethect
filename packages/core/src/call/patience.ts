/** The time a read gives its node. */
import { Context } from "effect";
import { Retries } from "../transport/retries.ts";
import { Timeout } from "../transport/timeout.ts";

/**
 * How long a read waits for its node, and how it is asked again: the same for all who share a
 * request.
 */
export const patienceOf = (context: Context.Context<never>) =>
  [Context.getOrUndefined(context, Timeout), Context.get(context, Retries)] as const;
