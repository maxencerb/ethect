/**
 * Events: each one a class, decoded from logs, asked for over a range of
 * blocks or watched as they happen.
 */
import { type Context, Data, type Duration, type Effect, type Schedule, type Stream } from "effect";
import type * as Abi from "../abi/Abi.ts";
import { effectOf } from "../abi/codec/parameters.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type { ErrorOf, IndexedOf, Solidity } from "../internal/abi.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type * as Wire from "../rpc/shapes/chain/Log.ts";
import type * as Transport from "../transport/service.ts";
import type { EvReplaced } from "../events/errors.ts";
import { type Asked, Source as source } from "../events/Source.ts";
import { encode as emittedOf, type Emitted as Encoded } from "./internal/emitted.ts";
import * as Internal from "./internal/event.ts";
import { named } from "./internal/fields.ts";

export { EvReplaced as Replaced } from "../events/errors.ts";
export { logs } from "../events/logs.ts";
export { pages } from "../events/pages.ts";
export { filter, polling, subscription } from "../events/sources.ts";
export { watch } from "../events/watch.ts";

/**
 * The address the logs of ether come from. Since Glamsterdam (EIP-7708), ether that moves from
 * an account to another leaves a log: an ERC-20 `Transfer`, from this address, with an amount in
 * wei.
 *
 * ```ts
 * // the ether an account received
 * Ev.logs(Erc20.Transfer, { address: Ev.ether, args: { to: me }, fromBlock });
 * ```
 *
 * It is no token and no recipient: it answers no call, and ether sent to it is lost.
 */
export const ether = "0xfffffffffffffffffffffffffffffffffffffffe" as Address.Address;

/**
 * A log that is in a block: its place in the chain is known, where the log a
 * node sends may still be pending.
 */
export interface Log extends Omit<
  Wire.Log,
  "blockHash" | "blockNumber" | "transactionHash" | "logIndex" | "removed"
> {
  readonly blockHash: Hash.Hash;
  readonly blockNumber: bigint;
  readonly transactionHash: Hash.Hash;
  readonly logIndex: number;
  /** `true` when a reorg took the log back. */
  readonly removed: boolean;
}

/** What every decoded event carries. */
export interface Emitted {
  /** Where the event comes from: address, block, transaction, index. */
  readonly log: Log;
}

/** Any event. */
export type Any = (new (value: any) => Emitted & { readonly _tag: string }) & {
  /** The types of the fields stored in topics. */
  readonly indexed: object;
};

/** One event, or several. */
export type Events = Any | ReadonlyArray<Any>;

/** What the events decode to: an instance of one of them. */
export type Of<E> =
  E extends ReadonlyArray<infer One extends Any>
    ? InstanceType<One>
    : E extends Any
      ? InstanceType<E>
      : never;

/** The value of a field, from its type. */
type ValueOf<T> = T extends Abi.Type<infer V, any> ? V : never;

/**
 * What an event of these fields holds. `as K` has it read from the definition and from nothing
 * else: as an entry of `Contract.make({ … })`, an event with no fields holds nothing, and not
 * whatever any event holds.
 */
type FieldsOf<F> = { readonly [K in keyof F as K]: ValueOf<F[K]> } & {};

/**
 * What a filter of these events fails with beside an `AbiError` and a transport's error: the
 * errors of the types of your own of the indexed fields it matches (`Abi.mapOrFail`), which
 * encode the values it is given. `never` for most events.
 *
 * A log whose fields do not decode is none of the events, whatever refused it: it is left
 * out, as `Ev.decode` leaves it out.
 */
export type FilterError<E extends Events> = E extends Any ? ErrorOf<E["indexed"]> : never;

/** Which logs to ask for. */
export interface Filter<E extends Events> {
  readonly address?: Address.Address | ReadonlyArray<Address.Address>;
  /** Indexed fields to match, each one value or several. For one event. */
  readonly args?: E extends Any
    ? {
        readonly [K in keyof E["indexed"]]?:
          | ValueOf<E["indexed"][K]>
          | ReadonlyArray<ValueOf<E["indexed"][K]>>;
      }
    : never;
  readonly fromBlock?: BlockId.BlockId;
  readonly toBlock?: BlockId.BlockId;
  /**
   * The most blocks one request asks for: a whole number, from 1. Anything else is no limit.
   * Default: a range is asked for at once, and in the pieces the node accepts once it refused it.
   */
  readonly maxRange?: number;
}

/** Where a page ends: its last block, on one chain. */
export interface Cursor {
  readonly toBlock: bigint;
  /** The hash of `toBlock`. */
  readonly hash: Hash.Hash;
}

/** The events of a range of blocks, with where the range ends. */
export interface Page<E extends Events> extends Cursor {
  readonly fromBlock: bigint;
  /**
   * Whether a reorg replaced blocks of the pages before, those in `after` included: what was saved
   * from `fromBlock` on is wrong, and this page and the next ones hold what is right. `false` when
   * the page follows them.
   */
  readonly replaces: boolean;
  /**
   * The latest block of the chain when the page was read, or the `"safe"` or `"finalized"` one with
   * such `confirmations`.
   */
  readonly head: bigint;
  /**
   * What to save to go on from here, as it is: `after` takes it back. The first block that was
   * read, then where the last pages end, this one last. A reorg takes out those it replaced. It is
   * whole each time: save it in the place of the one before.
   */
  readonly ends: ReadonlyArray<Cursor>;
  readonly events: ReadonlyArray<Of<E>>;
}

/** Which events to watch, and how. */
export interface WatchOptions<E extends Events> extends Omit<Filter<E>, "toBlock"> {
  /**
   * Only events this deep: under as many blocks, or in a block the node calls `"safe"` or
   * `"finalized"`. Default `0`: at once, and a reorg may take one back (`log.removed`).
   */
  readonly confirmations?: number | "safe" | "finalized";
  /**
   * How often to ask a transport that cannot push. Default: what `Block.Interval` says, which is
   * half the block time.
   */
  readonly interval?: Duration.Input;
  /**
   * When to ask again after a node that failed. The stream then goes on after the last thing it
   * gave: it misses nothing, and gives nothing twice. Default: never, the failure ends the stream.
   * It sets `Block.Retry`, which says which failures are never asked about again.
   */
  readonly retry?: Schedule.Schedule<unknown, Transport.Error>;
}

/** Which pages to read, and from where. */
export interface PagesOptions<E extends Events> extends WatchOptions<E> {
  /** The last block: the stream ends with its page. Default: it goes on with the chain. */
  readonly toBlock?: bigint;
  /**
   * The `ends` of the last page that was saved. It goes on after the last one that is still on the
   * chain. With none, it starts at `fromBlock`. It is read once: a stream that is started again
   * from a store is made again, with `Stream.unwrap`.
   */
  readonly after?: ReadonlyArray<Cursor>;
}

/** How logs arrive. The default picks from what the transport can do. */
export interface Source {
  readonly logs: (
    filter: Asked,
  ) => Stream.Stream<Wire.Log, Transport.Error | EvReplaced, Transport.Transport>;
}

// Read when this module loads: the file that makes it imports nothing that leads back here.
/**
 * The source `Ev.watch` reads. Its default is `Ev.subscription`, which is
 * `Ev.filter` on a transport that cannot push, which is `Ev.polling` on a node
 * that has no filters.
 *
 * A node may take the subscription and push nothing. So one that pushed no log for a minute is asked
 * for those of the last blocks: again after twice as long each time, up to ten minutes. When it has one
 * that it did not push, `Ev.filter` takes over, and the log has a warning.
 */
export const Source: Context.Reference<Source> = source;

/**
 * An event: a class whose instances are its decoded logs.
 *
 * An event with no fields is its name: `class Ping extends Ev.make("Ping") {}`.
 *
 * An instance is the fields and the `log` it comes from. `new` checks
 * nothing, so an instance built from a decoded log cannot throw. The class
 * says what a node knows the event by: its `signature` and its `topic`. Its
 * `indexed` holds the types of the fields stored in topics, which a filter
 * encodes its values with.
 *
 * An event that the contract declares `anonymous` says so. It has no `topic`: no log names it, so a
 * log is one when it has as many topics as the event has indexed fields, and decodes. Read those of
 * one contract at a time. A filter of it needs the `address`.
 *
 * ```ts
 * class LogNote extends Ev.make("LogNote", fields, { anonymous: true }) {}
 * ```
 */
export const make = <
  const Name extends string,
  const F extends Abi.Fields = {},
  const Anonymous extends boolean = false,
>(
  name: Name,
  fields?: F & Solidity<F>,
  options?: {
    /** Whether the contract declares the event `anonymous`. Default: `false`. */
    readonly anonymous?: Anonymous;
  },
): (new (value: FieldsOf<F> & Emitted) => FieldsOf<F> & Emitted & { readonly _tag: Name }) & {
  /** `Transfer(address,address,uint256)` */
  readonly signature: string;
  /** The hash of the signature: the first topic of its logs. An anonymous event has none. */
  readonly topic: Anonymous extends true ? undefined : Hash.Hash;
  readonly indexed: IndexedOf<F>;
} => {
  const definition = Internal.define(name, fields ?? {}, options?.anonymous === true);
  return class extends Data.TaggedClass(name)<{ readonly [field: string]: unknown }> {
    static readonly [Internal.TypeId] = definition;
    static readonly signature = definition.signature;
    static readonly indexed = named(definition.indexed.names, definition.indexed.types);
    static get topic() {
      return definition.topic;
    }
  } as never;
};

/**
 * Whether a definition is an event class `Ev.make` built: what tells it from a function or an
 * error in a contract read from an ABI that is not `as const`.
 */
export const isEv = (definition: unknown): definition is Any =>
  Internal.definitionOf(definition) !== undefined;

const isList = (events: Events | Readonly<Record<string, Any>>): events is ReadonlyArray<Any> =>
  Array.isArray(events);

/**
 * Decodes logs in one pass.
 *
 * - one event or an array: the matching logs, in the order of the logs, told apart by `_tag`
 * - a record: the matching logs, sorted under the key of their event
 *
 * A log that is none of the events is left out, and so is one that is not in
 * a block yet.
 */
export const decode: {
  /** The logs that are one of these events, decoded, in the order of the logs. The others are left out. */
  <const E extends Events>(events: E, logs: ReadonlyArray<Wire.Log>): ReadonlyArray<Of<E>>;
  /** The logs that are one of these events, decoded, each under the key of its event. */
  <const E extends Readonly<Record<string, Any>>>(
    events: E,
    logs: ReadonlyArray<Wire.Log>,
  ): { readonly [K in keyof E]: ReadonlyArray<InstanceType<E[K]>> };
} = (events: Events | Readonly<Record<string, Any>>, logs: ReadonlyArray<Wire.Log>): any => {
  if (typeof events === "function" || isList(events)) {
    const list = typeof events === "function" ? [events] : events;
    const decoded: Array<object> = [];
    Internal.decode(
      list.map((event) => [undefined, event] as const),
      logs,
      (_, event) => decoded.push(event),
    );
    return decoded;
  }
  const sorted: Record<string, Array<object>> = Object.fromEntries(
    Object.keys(events).map((key) => [key, []]),
  );
  Internal.decode(Object.entries(events), logs, (key, event) => sorted[key]!.push(event));
  return sorted;
};

/**
 * The topics and the data of the log a contract writes when it emits an event with these fields:
 * `Ev.decode` the other way, for a test with a log of its own. Add where the log is, its address,
 * its block and its transaction, and `Ev.decode` reads it.
 *
 * ```ts
 * const { topics, data } = yield* Ev.encode(Erc20.Transfer, { from, to, value: 7n });
 * ```
 *
 * A field stored as its hash is that hash, as in a decoded event: `Hash.keccak256Utf8("hello")`
 * for an indexed `string`. The instance of a decoded event is taken as it is, unless the event has
 * a field named `_tag` or `log`: an instance does not keep its value, and that fails.
 *
 * It fails with an `AbiError` that names the event and the field. The class of an event does not
 * say what a type of your own fails with (`Abi.mapOrFail`): its error is in the message.
 *
 * ```text
 * service   none
 * RPC       none
 * ```
 */
export const encode = <E extends Any>(
  event: E,
  fields: E extends new (value: (infer Fields) & Emitted) => any ? Fields : never,
): Effect.Effect<{ readonly topics: ReadonlyArray<Hex.Hex>; readonly data: Hex.Hex }, AbiError> =>
  effectOf(() => emittedOf(event, fields)) as Effect.Effect<Encoded, AbiError>;
