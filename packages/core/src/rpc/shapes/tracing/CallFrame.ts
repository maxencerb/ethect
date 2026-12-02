/** The `callTracer`: an execution as the tree of the calls it made. */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import { nullish, optional } from "../../../internal/schema.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

/** `onlyTopCall` leaves out the calls the top one made; `withLog` adds the logs each call emitted. */
export const configSchema = Schema.Struct({
  onlyTopCall: optional(Schema.Boolean),
  withLog: optional(Schema.Boolean),
});
export type Config = typeof configSchema.Type;

/**
 * A log a call emitted. `position` is how many calls its frame had made before
 * it, and `index` its place among the logs of the transaction.
 */
export const logSchema = Schema.Struct({
  address: Address.wireSchema,
  topics: Schema.Array(Hash.schema),
  data: Hex.schema,
  position: nullish(Quantity.numberSchema),
  index: nullish(Quantity.numberSchema),
});
export type Log = typeof logSchema.Type;

// A frame without the calls it made, which the recursion adds.
const own = Schema.Struct({
  type: Schema.String,
  from: Address.wireSchema,
  to: nullish(Address.wireSchema),
  value: nullish(Quantity.schema),
  gas: Quantity.schema,
  gasUsed: Quantity.schema,
  input: Hex.schema,
  output: nullish(Hex.schema),
  error: nullish(Schema.String),
  revertReason: nullish(Schema.String),
  logs: nullish(Schema.Array(logSchema)),
});

/**
 * One call: its opcode as `type` (`CALL`, `STATICCALL`, `DELEGATECALL`,
 * `CREATE`, …), the gas it was given and used, its input and output. A call
 * that failed has an `error`, and a `revertReason` when it reverted with a
 * message.
 */
export interface CallFrame extends Schema.Schema.Type<typeof own> {
  readonly calls?: ReadonlyArray<CallFrame>;
}

/** A {@link CallFrame} as it is on the wire. */
export interface Encoded extends Schema.Codec.Encoded<typeof own> {
  readonly calls?: ReadonlyArray<Encoded> | undefined;
}

/** A call frame, with the frames of the calls it made under `calls`. */
export const schema: Schema.Codec<CallFrame, Encoded> = Schema.Struct({
  ...own.fields,
  calls: optional(Schema.Array(Schema.suspend((): Schema.Codec<CallFrame, Encoded> => schema))),
});
