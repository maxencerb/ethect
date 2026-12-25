/**
 * The tracers a `debug_trace*` call can run: the options that select each one
 * and what it returns.
 */
import { Schema } from "effect";
import * as CallFrame from "./CallFrame.ts";
import * as Hash from "../../../primitives/Hash.ts";
import type { Codec } from "../../../internal/codec.ts";
import * as Prestate from "./Prestate.ts";
import * as StructLog from "./StructLog.ts";
import { optional } from "../../../internal/schema.ts";

/** The `4byteTracer`: how many calls each function selector got, under `selector-calldata size` keys. */
export const fourByteSchema = Schema.Record(Schema.String, Schema.Number);
/**
 * The `4byteTracer`: how many calls each function selector got, under `selector-calldata size`
 * keys.
 */
export type FourByte = typeof fourByteSchema.Type;

/**
 * What tracing a block returns: for each of its transactions the tracer's
 * result, or why the transaction could not be traced.
 */
export const blockSchema = <Result extends Codec>(result: Result) =>
  Schema.Array(
    Schema.Union([
      Schema.Struct({ txHash: Hash.schema, result }),
      Schema.Struct({ txHash: Hash.schema, error: Schema.String }),
    ]),
  );

/**
 * A tracer: the fields of the options that select and configure it, and what
 * it returns for one execution and for a block.
 */
export interface Tracer {
  readonly options: { readonly [name: string]: Codec };
  readonly execution: Codec;
  readonly block: Codec;
}

// Every tracer takes a `timeout`, a Go duration such as `"10s"`, and `reexec`,
// how many blocks the node may run again to rebuild a state it no longer has.
const tracer = <Options extends Tracer["options"], Result extends Codec>(
  options: Options,
  result: Result,
) => ({
  options: { ...options, timeout: optional(Schema.String), reexec: optional(Schema.Number) },
  execution: result,
  block: blockSchema(result),
});

/**
 * Every tracer, in the order a call is matched against them: the struct
 * logger when no tracer is named, geth's native tracers by name, then any
 * other name or JavaScript tracer, whose result is not known.
 */
export const tracers = [
  // Options that name no tracer: a `tracer` key, whatever it holds, is for a tracer below.
  tracer(
    { tracer: optional(Schema.Never), ...StructLog.configSchema.fields },
    StructLog.traceSchema,
  ),
  tracer(
    { tracer: Schema.Literal("callTracer"), tracerConfig: optional(CallFrame.configSchema) },
    CallFrame.schema,
  ),
  // Diff mode comes first: its config is the one that has to ask for it.
  tracer(
    { tracer: Schema.Literal("prestateTracer"), tracerConfig: Prestate.diffConfigSchema },
    Prestate.diffSchema,
  ),
  tracer(
    { tracer: Schema.Literal("prestateTracer"), tracerConfig: optional(Prestate.configSchema) },
    Prestate.schema,
  ),
  tracer({ tracer: Schema.Literal("4byteTracer") }, fourByteSchema),
  tracer({ tracer: Schema.Literal("noopTracer") }, Schema.Record(Schema.String, Schema.Never)),
  tracer({ tracer: Schema.String, tracerConfig: optional(Schema.Unknown) }, Schema.Unknown),
] as const;
