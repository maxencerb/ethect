/** EIP-5792 call batches: what `wallet_sendCalls` takes and answers. */
import { Schema, SchemaGetter } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import * as WalletCapabilities from "./WalletCapabilities.ts";
import { attached } from "../../../internal/attached.ts";
import { optional } from "../../../internal/schema.ts";

/** One call of a batch. */
export const callSchema = Schema.Struct({
  to: optional(Address.wireSchema),
  data: optional(Hex.schema),
  value: optional(Quantity.schema),
  capabilities: optional(WalletCapabilities.requestSchema),
});
export type Call = typeof callSchema.Type;

/**
 * A batch of calls for a wallet to send in order, on one chain.
 *
 * - `atomicRequired`: whether the wallet must run all of them or none, with
 *   nothing in between. A wallet that cannot rejects the batch.
 * - `from`: the sending account. Left out, the wallet lets the user choose.
 * - `id`: an id of the app's choosing, unique per sender. Left out, the wallet
 *   makes one.
 * - `version`: the version of the EIP this shape is the one of. A wallet's
 *   answers name their own, whatever it is.
 */
export const schema = Schema.Struct({
  version: Schema.Literal("2.0.0"),
  id: optional(Schema.String),
  from: optional(Address.wireSchema),
  chainId: Quantity.numberSchema,
  atomicRequired: Schema.Boolean,
  calls: Schema.Array(callSchema),
  capabilities: optional(WalletCapabilities.requestSchema),
});
export type Calls = typeof schema.Type;

const Result = Schema.Struct({
  id: Schema.String,
  capabilities: attached,
});

/**
 * What `wallet_sendCalls` answers: the id to ask for the batch's status with.
 * A wallet from before version 2.0.0 answers the id alone, read as `{ id }`.
 * What cannot be read beside the id is left out: the wallet has the batch.
 */
export const resultSchema = Schema.Union([
  Result,
  Schema.String.pipe(
    Schema.decodeTo(Result, {
      decode: SchemaGetter.transform((id) => ({ id })),
      encode: SchemaGetter.transform(({ id }) => id),
    }),
  ),
]);
export type Result = typeof resultSchema.Type;
