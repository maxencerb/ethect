import type { Duration, Stream } from "effect";
import type * as Ev from "../contract/Ev.ts";
import { todoStream } from "../internal/todo.ts";
import type * as Transport from "../transport/service.ts";
import type { Filter } from "./logs.ts";

/** Which events to watch, and how. */
export interface WatchOptions<E extends Ev.Events> extends Omit<Filter<E>, "toBlock"> {
  /** Only events this deep. Default `0`: at once, and a reorg may take one back (`log.removed`). */
  readonly confirmations?: number;
  /** How often to ask a transport that cannot push. Default: the block time. */
  readonly interval?: Duration.Input;
}

/** Events as they happen. With `fromBlock`, the past ones first. */
export const watch: <const E extends Ev.Events>(
  events: E,
  options?: WatchOptions<E>,
) => Stream.Stream<Ev.Of<E>, Transport.Error, Transport.Transport> = () => todoStream("Ev.watch");
