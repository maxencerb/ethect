/** `eth_` methods that run calls without sending a transaction. */
import * as AccessList from "../../shapes/chain/AccessList.ts";
import * as BlockId from "../../shapes/BlockId.ts";
import * as BlockOverride from "../../shapes/execution/BlockOverride.ts";
import * as Hex from "../../../primitives/Hex.ts";
import { optional } from "../../../internal/schema.ts";
import type { _ } from "../../../internal/names.ts";
import * as Method from "../../Method.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import * as Simulate from "../../shapes/execution/Simulate.ts";
import * as StateOverride from "../../shapes/execution/StateOverride.ts";
import * as TransactionRequest from "../../shapes/execution/TransactionRequest.ts";

/** Runs a call without sending a transaction and returns its return data. */
export const call = Method.make<[request: _, block?: _, stateOverride?: _, blockOverride?: _]>()(
  "eth_call",
  [
    TransactionRequest.schema,
    optional(BlockId.schema),
    optional(StateOverride.schema),
    optional(BlockOverride.schema),
  ],
  Hex.schema,
);

/** The gas a transaction would need. */
export const estimateGas = Method.make<
  [request: _, block?: _, stateOverride?: _, blockOverride?: _]
>()(
  "eth_estimateGas",
  [
    TransactionRequest.schema,
    optional(BlockId.schema),
    optional(StateOverride.schema),
    optional(BlockOverride.schema),
  ],
  Quantity.schema,
);

/** The access list a transaction would use, and its gas with that list. */
export const createAccessList = Method.make<[request: _, block?: _]>()(
  "eth_createAccessList",
  [TransactionRequest.schema, optional(BlockId.schema)],
  AccessList.resultSchema,
);

/**
 * Simulates calls in a sequence of blocks, each with its own overrides. The
 * blocks carry their transactions in full with `returnFullTransactions`.
 */
export const simulateV1 = Method.overload(
  Method.make<[payload: _, block?: _]>()(
    "eth_simulateV1",
    [Simulate.fullPayloadSchema, optional(BlockId.schema)],
    Simulate.fullSchema,
  ),
  Method.make<[payload: _, block?: _]>()(
    "eth_simulateV1",
    [Simulate.payloadSchema, optional(BlockId.schema)],
    Simulate.schema,
  ),
);
