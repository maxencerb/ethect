/** `eth_simulateV1`: running calls in a sequence of made-up blocks. */
import { Effect, Schema } from "effect";
import * as Block from "../chain/Block.ts";
import * as BlockOverride from "./BlockOverride.ts";
import * as Hex from "../../../primitives/Hex.ts";
import { named, nullish, optional } from "../../../internal/schema.ts";
import * as Log from "../chain/Log.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import * as RpcError from "../../../errors/RpcError.ts";
import * as StateOverride from "./StateOverride.ts";
import * as TransactionRequest from "./TransactionRequest.ts";

const payload = {
  blockStateCalls: Schema.Array(
    Schema.Struct({
      blockOverrides: optional(BlockOverride.schema),
      stateOverrides: optional(StateOverride.schema),
      calls: optional(Schema.Array(TransactionRequest.schema)),
    }),
  ),
  traceTransfers: optional(Schema.Boolean),
  validation: optional(Schema.Boolean),
};

const payloadFields = {
  ...payload,
  returnFullTransactions: optional(Schema.Literal(false)),
};
/** The type of {@link payloadSchema}, under a name: what is built on it stays short. */
export interface payloadSchema extends Schema.Struct<typeof payloadFields> {
  readonly Type: Payload;
}

/**
 * What to simulate: blocks, each with its overrides and its calls, where every
 * call sees the state the ones before it left.
 *
 * - `traceTransfers`: report ETH transfers as ERC-20 `Transfer` logs. Since Glamsterdam they are
 *   there without it, from `Ev.ether`.
 * - `validation`: check nonces, balances and fees as a real block would.
 */
export const payloadSchema: payloadSchema = Schema.Struct(payloadFields);
/**
 * What to simulate: blocks, each with its overrides and its calls, where every call sees the state
 * the ones before it left.
 */
export interface Payload extends Schema.Struct.Type<typeof payloadFields> {}

const fullPayloadFields = {
  ...payload,
  returnFullTransactions: Schema.Literal(true),
};
/** The type of {@link fullPayloadSchema}, under a name: what is built on it stays short. */
export interface fullPayloadSchema extends Schema.Struct<typeof fullPayloadFields> {
  readonly Type: FullPayload;
}

/** A payload asking for the simulated blocks with their transactions in full. */
export const fullPayloadSchema: fullPayloadSchema = Schema.Struct(fullPayloadFields);
/** A payload asking for the simulated blocks with their transactions in full. */
export interface FullPayload extends Schema.Struct.Type<typeof fullPayloadFields> {}

// Monad gives a message and no code. -32000 is the code geth gives an error that has none.
const callError = RpcError.Wire.mapFields((fields) => ({
  ...fields,
  code: fields.code.pipe(Schema.withDecodingDefaultKey(Effect.succeed(-32000))),
}));

const callFields = {
  status: named({ "0x1": "success", "0x0": "failure" }),
  returnData: Hex.schema,
  gasUsed: Quantity.schema,
  maxUsedGas: nullish(Quantity.schema),
  logs: optional(Schema.Array(Log.schema)),
  error: optional(callError),
};
/** The type of {@link callSchema}, under a name: what is built on it stays short. */
export interface callSchema extends Schema.Struct<typeof callFields> {
  readonly Type: Call;
}

/**
 * The outcome of one simulated call. A failed call has an `error` and no logs:
 * the node's error object, which `RpcError.fromWire` classifies as it does the
 * error of a whole call. `maxUsedGas` is the most gas the call held at once,
 * before refunds.
 */
export const callSchema: callSchema = Schema.Struct(callFields);
/** The outcome of one simulated call. */
export interface Call extends Schema.Struct.Type<typeof callFields> {}

const calls = { calls: Schema.Array(callSchema) };

/** The simulated blocks, each with the outcomes of its calls. */
export const schema = Schema.Array(Schema.Struct({ ...Block.schema.fields, ...calls }));
/** The simulated blocks, each with the outcomes of its calls. */
export type Simulate = typeof schema.Type;

/** The simulated blocks with their transactions in full. */
export const fullSchema = Schema.Array(Schema.Struct({ ...Block.fullSchema.fields, ...calls }));
/** The simulated blocks with their transactions in full. */
export type Full = typeof fullSchema.Type;
