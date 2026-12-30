/** The `callTracer`: an execution as the tree of the calls it made. */
import { Effect, Schema, SchemaGetter, SchemaTransformation } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import { TOO_DEEP } from "../../../internal/codec.ts";
import { nullish, optional } from "../../../internal/schema.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

const configFields = {
  onlyTopCall: optional(Schema.Boolean),
  withLog: optional(Schema.Boolean),
};
/** The type of {@link configSchema}, under a name: what is built on it stays short. */
export interface configSchema extends Schema.Struct<typeof configFields> {
  readonly Type: Config;
}

/** `onlyTopCall` leaves out the calls the top one made; `withLog` adds the logs each call emitted. */
export const configSchema: configSchema = Schema.Struct(configFields);
/**
 * `onlyTopCall` leaves out the calls the top one made; `withLog` adds the logs each call emitted.
 */
export interface Config extends Schema.Struct.Type<typeof configFields> {}

const logFields = {
  address: Address.wireSchema,
  topics: Schema.Array(Hash.schema),
  data: Hex.schema,
  position: nullish(Quantity.numberSchema),
  index: nullish(Quantity.numberSchema),
};
/** The type of {@link logSchema}, under a name: what is built on it stays short. */
export interface logSchema extends Schema.Struct<typeof logFields> {
  readonly Type: Log;
}

/**
 * A log a call emitted. `position` is how many calls its frame had made before
 * it, and `index` its place among the logs of the transaction.
 */
export const logSchema: logSchema = Schema.Struct(logFields);
/** A log a call emitted. */
export interface Log extends Schema.Struct.Type<typeof logFields> {}

// A quantity that may be below zero, written `-0x1`.
const signed = Schema.Union([
  Quantity.schema,
  Schema.String.check(Schema.isPattern(/^-0x[0-9a-f]+$/i)).pipe(
    Schema.decodeTo(Schema.BigInt, {
      decode: SchemaGetter.transform((hex) => -BigInt(hex.slice(1))),
      encode: SchemaGetter.transform((value) => `-0x${(-value).toString(16)}`),
    }),
  ),
]);

// A frame without the calls it made, which the recursion adds.
const own = Schema.Struct({
  type: Schema.String,
  from: Address.wireSchema,
  to: nullish(Address.wireSchema),
  value: nullish(Quantity.schema),
  gas: Quantity.schema,
  gasUsed: Quantity.schema,
  regularGasUsed: nullish(Quantity.schema),
  stateGasUsed: nullish(signed),
  stateGasReservoir: nullish(Quantity.schema),
  gasRefund: nullish(Quantity.schema),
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
 * message. Where the chain prices state apart, `regularGasUsed` and
 * `stateGasUsed` split the gas: a call that gives state back is below zero.
 * `stateGasReservoir` is the gas kept for state when the call started, and
 * `gasRefund` that of the transaction, on the first frame.
 */
export interface CallFrame extends Schema.Schema.Type<typeof own> {
  readonly calls?: ReadonlyArray<CallFrame>;
}

/** A {@link CallFrame} as it is on the wire. */
export interface Encoded extends Schema.Codec.Encoded<typeof own> {
  readonly calls?: ReadonlyArray<Encoded> | undefined;
}

// The calls of a frame are read once the frames above have left the stack: the EVM allows a
// thousand frames, each inside the one before, and read in one go they would fill it.
const later = SchemaGetter.transformEffect<any, any>((calls: ReadonlyArray<unknown>) =>
  calls.length === 0 ? Effect.succeed(calls) : Effect.suspend(() => Effect.succeed(calls)),
);

// `frame` and `schema` are cast: on the wire, TypeScript sees their `calls` as `unknown`.
const frame: Schema.Codec<CallFrame, Encoded> = Schema.Struct({
  ...own.fields,
  calls: optional(
    Schema.Array(Schema.Unknown).pipe(
      Schema.decodeTo(Schema.Array(Schema.suspend((): Schema.Codec<CallFrame, Encoded> => frame)), {
        decode: later,
        encode: later,
      }),
    ),
  ),
}) as never;

// Twice what the EVM allows. A node could send more, which no program could write or compare.
const DEEPEST = 2_048;

const isShallow = Schema.makeFilter((top: unknown) => {
  let level: ReadonlyArray<any> = [top];
  for (let depth = 0; level.length > 0; depth++) {
    if (depth === DEEPEST) return TOO_DEEP;
    level = level.flatMap((each) => (Array.isArray(each?.calls) ? each.calls : []));
  }
  return true;
});

/** A call frame, with the frames of the calls it made under `calls`. */
export const schema: Schema.Codec<CallFrame, Encoded> = Schema.Unknown.check(isShallow).pipe(
  Schema.decodeTo(frame, SchemaTransformation.passthrough({ strict: false })),
) as never;
