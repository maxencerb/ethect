/** New blocks, as one stream per transport that everyone who watches shares. */
import { Context, type Duration, type Stream } from "effect";
import { todoStream } from "../internal/todo.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Transport from "../transport/service.ts";

/** What a watcher needs of a block: where it is, and what it follows. */
export interface Head {
  readonly number: bigint;
  readonly hash: Hash.Hash;
  readonly parentHash: Hash.Hash;
  readonly timestamp: bigint;
}

/**
 * The latest block at once, then every new one: pushed when the transport can, polled
 * otherwise. Shared by all who watch.
 */
export const watch: Stream.Stream<Head, Transport.Error, Transport.Transport> =
  todoStream("Block.watch");

/** How often to ask a transport that cannot push. `"auto"`, the default, follows the block time. */
export const Interval: Context.Reference<Duration.Input | "auto"> = Context.Reference<
  Duration.Input | "auto"
>("@ethect/core/Block/Interval", { defaultValue: () => "auto" });
