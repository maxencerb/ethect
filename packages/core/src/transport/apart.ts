/**
 * What leaves in an HTTP request of its own, over a node that is sent batches. A batch is answered
 * once each of its calls is: the question of the chain of a node, which has the time of the node,
 * would be as late as the longest call beside it, whatever time that one was given.
 */
import { Context } from "effect";

/** Reference: whether a request is left out of the batch. It is said inside the library only. */
export const Apart: Context.Reference<boolean> = Context.Reference<boolean>(
  "@ethect/core/Transport/Apart",
  { defaultValue: () => false },
);
