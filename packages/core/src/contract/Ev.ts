/**
 * Events: each one a class, decoded from logs, asked for over a range of
 * blocks or watched as they happen.
 */
import { Data } from "effect";
import type * as Abi from "../abi/Abi.ts";
import type { IndexedKeys, Solidity, TypeOf } from "../internal/abi.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Wire from "../rpc/shapes/chain/Log.ts";
import * as Internal from "./internal/event.ts";
import { named } from "./internal/fields.ts";

export { type Filter, logs } from "../events/logs.ts";
export { type Page, pages } from "../events/pages.ts";
export { Source } from "../events/Source.ts";
export { filter, polling, subscription } from "../events/sources.ts";
export { watch, type WatchOptions } from "../events/watch.ts";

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
  /** The fields stored in topics. */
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

/**
 * An event: a class whose instances are its decoded logs.
 *
 * An instance is the fields and the `log` it comes from. `new` checks
 * nothing, so an instance built from a decoded log cannot throw. The class
 * says what a node knows the event by: its `signature` and its `topic`. Its
 * `indexed` is there for its type, the values a filter takes: when the program
 * runs it holds the types of those fields.
 */
export const make = <const Name extends string, const F extends Abi.Fields>(
  name: Name,
  fields: F & Solidity<F>,
): (new (value: TypeOf<F> & Emitted) => TypeOf<F> & Emitted & { readonly _tag: Name }) & {
  /** `Transfer(address,address,uint256)` */
  readonly signature: string;
  /** The hash of the signature: the first topic of its logs. */
  readonly topic: Hash.Hash;
  readonly indexed: Pick<TypeOf<F>, IndexedKeys<F>>;
} => {
  const definition = Internal.define(name, fields);
  return class extends Data.TaggedClass(name)<{ readonly [field: string]: unknown }> {
    static readonly [Internal.TypeId] = definition;
    static readonly signature = definition.signature;
    static readonly topic = definition.topic;
    static readonly indexed = named(definition.indexed.names, definition.indexed.types);
  } as never;
};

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
  <const E extends Events>(events: E, logs: ReadonlyArray<Wire.Log>): ReadonlyArray<Of<E>>;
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
