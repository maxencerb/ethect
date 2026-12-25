/**
 * The struct logger, the tracer a `debug_trace*` call runs when it names none:
 * one log per opcode executed.
 */
import { Schema } from "effect";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import { nullish, optional, prefixed, record } from "../../../internal/schema.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

/**
 * What each log captures: the stack and the storage unless disabled, the
 * memory and the return data only when enabled. `limit` caps the number of
 * logs, and `debug` has the node print them as it runs.
 */
export const configSchema = Schema.Struct({
  enableMemory: optional(Schema.Boolean),
  disableStack: optional(Schema.Boolean),
  disableStorage: optional(Schema.Boolean),
  enableReturnData: optional(Schema.Boolean),
  debug: optional(Schema.Boolean),
  limit: optional(Schema.Number),
});
export type Config = typeof configSchema.Type;

// geth 1.16.0 and before write the memory and the storage with no `0x`: so do the clients made of it.
const Bytes = prefixed(Hex.schema);
const Word = prefixed(Hash.schema);

/**
 * One executed opcode, with the state it ran on: the gas left, the stack from
 * bottom to top and the memory in 32-byte words. `storage` is set on `SLOAD`
 * and `SSTORE` only, and holds every slot the contract touched so far.
 */
export const schema = Schema.Struct({
  pc: Schema.Number,
  op: Schema.String,
  gas: Schema.Number,
  gasCost: Schema.Number,
  depth: Schema.Number,
  error: nullish(Schema.String),
  refund: nullish(Schema.Number),
  stack: nullish(Schema.Array(Quantity.schema)),
  memory: nullish(Schema.Array(Bytes)),
  returnData: nullish(Bytes),
  storage: nullish(record(Word, Word)),
});
export type StructLog = typeof schema.Type;

/** The trace of one execution: the gas it used, whether it failed, what it returned and its logs. */
export const traceSchema = Schema.Struct({
  gas: Schema.Number,
  failed: Schema.Boolean,
  returnValue: Bytes,
  structLogs: Schema.Array(schema),
});
export type Trace = typeof traceSchema.Type;
