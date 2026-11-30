import { todoStream } from "../internal/todo.ts";
import type { Source } from "./Source.ts";

/** `eth_subscribe`: pushed by the node. */
export const subscription: Source = { logs: () => todoStream("Ev.subscription") };

/** `eth_newFilter`, then `eth_getFilterChanges` at every interval. */
export const filter: Source = { logs: () => todoStream("Ev.filter") };

/** `eth_getLogs` over the new blocks, at every interval. */
export const polling: Source = { logs: () => todoStream("Ev.polling") };
