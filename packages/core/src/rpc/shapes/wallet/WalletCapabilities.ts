/**
 * EIP-5792 capabilities: the optional features of a wallet (`atomic`,
 * `paymasterService`, `flowControl`, …), each defined by an ERC of its own.
 * What a wallet says of one is left open. What a program asks for is typed for the two that apps use,
 * {@link Asked}.
 */
import { Schema } from "effect";
import type * as Hex from "../../../primitives/Hex.ts";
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

/**
 * Capabilities that a program asks for with a send, by name. The two that have a standard are typed: a
 * misspelt key of theirs does not compile, where a wallet would drop it. Any other name is open.
 */
export type Asked = {
  /** ERC-7677: a paymaster pays for the gas. */
  readonly paymasterService?: {
    /** The paymaster, at an address that the wallet can ask. Everybody at the wallet can read it. */
    readonly url: string;
    /** What the paymaster asks to know: the id of a policy, for one. */
    readonly context?: { readonly [key: string]: unknown };
    /** A wallet that has no such capability sends the calls without it. */
    readonly optional?: boolean;
  };
  /** ERC-8021: bytes after the calldata, that say which app sent the calls. */
  readonly dataSuffix?: {
    readonly value: Hex.Hex;
    /** A wallet that has no such capability sends the calls without it. */
    readonly optional?: boolean;
  };
  readonly [name: string]:
    | { readonly optional?: boolean; readonly [key: string]: unknown }
    | undefined;
};

/** A wallet's capabilities by chain id. Those under chain 0 hold on every chain. */
export const byChainSchema = record(Quantity.numberSchema, schema);
/** A wallet's capabilities by chain id. */
export type ByChain = typeof byChainSchema.Type;
