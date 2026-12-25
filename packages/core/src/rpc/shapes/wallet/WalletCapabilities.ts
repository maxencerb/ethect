/**
 * EIP-5792 capabilities: the optional features of a wallet (`atomic`,
 * `paymasterService`, `flowControl`, …), each defined by an ERC of its own.
 * Only their envelope is typed here; what a capability holds is left open.
 */
import { Schema } from "effect";
import * as Quantity from "../../../primitives/Quantity.ts";
import { optional, record } from "../../../internal/schema.ts";

const Payload = Schema.Record(Schema.String, Schema.Unknown);

/** Capabilities by name, as a wallet reports them or attaches them to an answer. */
export const schema = Schema.Record(Schema.String, Payload);
/** Capabilities by name, as a wallet reports them or attaches them to an answer. */
export type WalletCapabilities = typeof schema.Type;

/**
 * Capabilities asked for with a request, by name. A wallet that lacks one of
 * them rejects the request, unless that one is marked `optional`.
 */
export const requestSchema = Schema.Record(
  Schema.String,
  Schema.StructWithRest(Schema.Struct({ optional: optional(Schema.Boolean) }), [Payload]),
);
/** Capabilities asked for with a request, by name. */
export type Request = typeof requestSchema.Type;

/** A wallet's capabilities by chain id. Those under chain 0 hold on every chain. */
export const byChainSchema = record(Quantity.numberSchema, schema);
/** A wallet's capabilities by chain id. */
export type ByChain = typeof byChainSchema.Type;
