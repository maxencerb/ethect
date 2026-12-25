/** `eth_` methods about the node itself: its chain, its head, its accounts, what it keeps. */
import { Schema, SchemaTransformation } from "effect";
import { count } from "../../../internal/schema.ts";
import * as Address from "../../../primitives/Address.ts";
import * as Capabilities from "../../shapes/node/Capabilities.ts";
import * as ChainConfig from "../../shapes/node/ChainConfig.ts";
import * as Method from "../../Method.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import * as SyncStatus from "../../shapes/node/SyncStatus.ts";

/**
 * The chain id of the network (EIP-155). No network has 0: what is signed for it is good on every
 * chain, so it is no answer.
 */
export const chainId = Method.make()(
  "eth_chainId",
  [],
  Quantity.numberSchema.check(Schema.isGreaterThan(0)),
);

/** The number of the most recent block. */
export const blockNumber = Method.make()("eth_blockNumber", [], Quantity.schema);

/** Whether the node is syncing, and how far it is. */
export const syncing = Method.make()("eth_syncing", [], SyncStatus.schema);

/** The address that receives the node's block rewards. */
export const coinbase = Method.make()("eth_coinbase", [], Address.wireSchema);

/** The accounts the node or wallet holds keys for. */
export const accounts = Method.make()("eth_accounts", [], Schema.Array(Address.wireSchema));

const decimal = Schema.String.check(Schema.isPattern(/^\d+$/)).pipe(
  Schema.decodeTo(Schema.Int, SchemaTransformation.numberFromString),
);

/** The version of the `eth` wire protocol. Not served by every client. */
export const protocolVersion = Method.make()(
  "eth_protocolVersion",
  [],
  // anvil answers with a JSON number, and Tenderly in decimal
  Schema.Union([count, decimal]),
);

/** The fork configuration: the fork in effect, the next and the last (EIP-7910). */
export const config = Method.make()("eth_config", [], ChainConfig.schema);

/** What history the node keeps, for routing queries to a node that can answer them. */
export const capabilities = Method.make()("eth_capabilities", [], Capabilities.schema);
