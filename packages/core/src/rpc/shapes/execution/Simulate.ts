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

/**
 * What to simulate: blocks, each with its overrides and its calls, where every
 * call sees the state the ones before it left.
 *
 * - `traceTransfers`: report ETH transfers as ERC-20 `Transfer` logs.
 * - `validation`: check nonces, balances and fees as a real block would.
 */
export const payloadSchema = Schema.Struct({
  ...payload,
  returnFullTransactions: optional(Schema.Literal(false)),
});
export type Payload = typeof payloadSchema.Type;

/** A payload asking for the simulated blocks with their transactions in full. */
export const fullPayloadSchema = Schema.Struct({
  ...payload,
  returnFullTransactions: Schema.Literal(true),
});
export type FullPayload = typeof fullPayloadSchema.Type;

// Monad gives a message and no code. -32000 is the code geth gives an error that has none.
const callError = RpcError.Wire.mapFields((fields) => ({
  ...fields,
  code: fields.code.pipe(Schema.withDecodingDefaultKey(Effect.succeed(-32000))),
}));

/**
 * The outcome of one simulated call. A failed call has an `error` and no logs:
 * the node's error object, which `RpcError.fromWire` classifies as it does the
 * error of a whole call. `maxUsedGas` is the most gas the call held at once,
 * before refunds.
 */
export const callSchema = Schema.Struct({
  status: named({ "0x1": "success", "0x0": "failure" }),
  returnData: Hex.schema,
  gasUsed: Quantity.schema,
  maxUsedGas: nullish(Quantity.schema),
  logs: optional(Schema.Array(Log.schema)),
  error: optional(callError),
});
export type Call = typeof callSchema.Type;

const calls = { calls: Schema.Array(callSchema) };

/** The simulated blocks, each with the outcomes of its calls. */
export const schema = Schema.Array(Schema.Struct({ ...Block.schema.fields, ...calls }));
export type Simulate = typeof schema.Type;

/** The simulated blocks with their transactions in full. */
export const fullSchema = Schema.Array(Schema.Struct({ ...Block.fullSchema.fields, ...calls }));
export type Full = typeof fullSchema.Type;
