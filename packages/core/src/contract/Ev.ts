/**
 * Events: each one a class, decoded from logs, asked for over a range of
 * blocks or watched as they happen.
 */
import type * as Abi from "../abi/Abi.ts";
import type { IndexedKeys, Solidity, TypeOf } from "../internal/abi.ts";
import { todoSync } from "../internal/todo.ts";
import type * as Log from "../rpc/shapes/chain/Log.ts";

export { type Filter, logs } from "../events/logs.ts";
export { type Page, pages } from "../events/pages.ts";
export { Source } from "../events/Source.ts";
export { filter, polling, subscription } from "../events/sources.ts";
export { watch, type WatchOptions } from "../events/watch.ts";

/** What every decoded event carries. */
export interface Emitted {
  /** Where the event comes from: address, block, transaction, index. */
  readonly log: Log.Log;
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

/** An event: a class whose instances are its decoded logs. */
export const make: <const Name extends string, const F extends Abi.Fields>(
  name: Name,
  fields: F & Solidity<F>,
) => (new (value: TypeOf<F>) => TypeOf<F> & Emitted & { readonly _tag: Name }) & {
  readonly indexed: Pick<TypeOf<F>, IndexedKeys<F>>;
} = () => todoSync("Ev.make");

/**
 * Decodes logs in one pass.
 *
 * - one event or an array: the matching logs, in the order of the logs, told apart by `_tag`
 * - a record: the matching logs, sorted under the key of their event
 *
 * A log that is none of the events is left out.
 */
export const decode: {
  <const E extends Events>(events: E, logs: ReadonlyArray<Log.Log>): ReadonlyArray<Of<E>>;
  <const E extends Readonly<Record<string, Any>>>(
    events: E,
    logs: ReadonlyArray<Log.Log>,
  ): { readonly [K in keyof E]: ReadonlyArray<InstanceType<E[K]>> };
} = () => todoSync("Ev.decode");
