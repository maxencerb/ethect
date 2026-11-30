import type { Stream } from "effect";
import type * as Ev from "../contract/Ev.ts";
import { todoStream } from "../internal/todo.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Transport from "../transport/service.ts";
import type { WatchOptions } from "./watch.ts";

/** The events of a range of blocks, with where the range ends: a cursor to resume from. */
export interface Page<E extends Ev.Events> {
  readonly fromBlock: bigint;
  readonly toBlock: bigint;
  /** The hash of `toBlock`. A later page that does not follow it means a reorg. */
  readonly hash: Hash.Hash;
  readonly events: ReadonlyArray<Ev.Of<E>>;
}

/** Past then live, one range of blocks at a time. An empty range is still a page. */
export const pages: <const E extends Ev.Events>(
  events: E,
  options?: WatchOptions<E> & { readonly toBlock?: bigint },
) => Stream.Stream<Page<E>, Transport.Error, Transport.Transport> = () => todoStream("Ev.pages");
