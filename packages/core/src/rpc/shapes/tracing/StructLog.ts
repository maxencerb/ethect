/**
 * The struct logger, the tracer a `debug_trace*` call runs when it names none:
 * one log per opcode executed.
 */
import { Schema } from "effect";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import { nullish, optional, prefixed, record } from "../../../internal/schema.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

const configFields = {
  enableMemory: optional(Schema.Boolean),
  disableStack: optional(Schema.Boolean),
  disableStorage: optional(Schema.Boolean),
  enableReturnData: optional(Schema.Boolean),
  debug: optional(Schema.Boolean),
  limit: optional(Schema.Number),
};
/** The type of {@link configSchema}, under a name: what is built on it stays short. */
export interface configSchema extends Schema.Struct<typeof configFields> {
  readonly Type: Config;
}

/**
 * What each log captures: the stack and the storage unless disabled, the
 * memory and the return data only when enabled. `limit` caps the size of the
 * logs, in bytes for geth and in logs for reth, and `debug` has the node print
 * them as it runs.
 */
export const configSchema: configSchema = Schema.Struct(configFields);
/**
 * What each log captures: the stack and the storage unless disabled, the memory and the return data
 * only when enabled.
 */
export interface Config extends Schema.Struct.Type<typeof configFields> {}

// geth 1.16.0 and before write the memory and the storage with no `0x`: so do the clients made of it.
const Bytes = prefixed(Hex.schema);
const Word = prefixed(Hash.schema);

const fields = {
  pc: Schema.Number,
  op: Schema.String,
  gas: Schema.Number,
  gasCost: Schema.Number,
  stateGasCost: nullish(Schema.Number),
  stateGasReservoir: nullish(Schema.Number),
  depth: Schema.Number,
  error: nullish(Schema.String),
  refund: nullish(Schema.Number),
  stack: nullish(Schema.Array(Quantity.schema)),
  memory: nullish(Schema.Array(Bytes)),
  returnData: nullish(Hex.schema),
  storage: nullish(record(Word, Word)),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: StructLog;
}

/**
 * One executed opcode, with the state it ran on: the gas left, the stack from
 * bottom to top and the memory in 32-byte words. `storage` is set on `SLOAD`
 * and `SSTORE` only, and holds every slot the contract touched so far. Where
 * the chain prices state apart, `stateGasCost` is what the opcode takes for
 * state, below zero when it gives state back, and `stateGasReservoir` the gas
 * kept for state before it: both are left out when zero.
 */
export const schema: schema = Schema.Struct(fields);
/**
 * One executed opcode, with the state it ran on: the gas left, the stack from bottom to top and the
 * memory in 32-byte words.
 */
export interface StructLog extends Schema.Struct.Type<typeof fields> {}

// A JSON number, as all the gas of a trace is. reth 2.12 and anvil 1.11 write these in hex.
const total = nullish(Schema.Union([Schema.Number, Quantity.numberSchema]));

const traceFields = {
  gas: Schema.Number,
  regularGasUsed: total,
  stateGasUsed: total,
  gasRefund: total,
  failed: Schema.Boolean,
  returnValue: Bytes,
  structLogs: Schema.Array(schema),
};
/** The type of {@link traceSchema}, under a name: what is built on it stays short. */
export interface traceSchema extends Schema.Struct<typeof traceFields> {
  readonly Type: Trace;
}

/**
 * The trace of one execution: the gas it used, whether it failed, what it
 * returned and its logs. Where the chain prices state apart, `regularGasUsed`
 * and `stateGasUsed` split the gas before `gasRefund` is taken from it.
 */
export const traceSchema: traceSchema = Schema.Struct(traceFields);
/**
 * The trace of one execution: the gas it used, whether it failed, what it returned and its logs.
 */
export interface Trace extends Schema.Struct.Type<typeof traceFields> {}
