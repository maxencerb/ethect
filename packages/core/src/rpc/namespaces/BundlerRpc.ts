/**
 * What an ERC-4337 bundler serves (ERC-7769), and how each of the two that are open source is
 * asked for the fees it takes. A bundler is a server of its own: `Bundler.ask` of
 * `@ethect/core/erc4337` sends a request to it, rather than to the node a program reads.
 */
import { Schema } from "effect";
import type { _ } from "../../internal/names.ts";
import { optional } from "../../internal/schema.ts";
import * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Method from "../Method.ts";
import * as UserOperation from "../shapes/bundler/UserOperation.ts";
import * as StateOverride from "../shapes/execution/StateOverride.ts";

export { chainId } from "./Eth.ts";

// --- operations -----------------------------------------------------------

/**
 * Gives a signed operation to the bundler, and returns its hash. The bundler runs the validation
 * of the account and of the paymaster first: an operation they refuse is refused here, and is
 * not sent.
 */
export const sendUserOperation = Method.make<[operation: _, entryPoint: _]>()(
  "eth_sendUserOperation",
  [UserOperation.anySchema, Address.wireSchema],
  Hash.schema,
);

/**
 * The gas an operation needs. Its gas limits are not read, and its signature only has to be as
 * long as a real one. A call that reverts fails with `ExecutionReverted`.
 */
export const estimateUserOperationGas = Method.make<
  [operation: _, entryPoint: _, stateOverride?: _]
>()(
  "eth_estimateUserOperationGas",
  [UserOperation.anySchema, Address.wireSchema, optional(StateOverride.schema)],
  UserOperation.gasSchema,
);

/**
 * An operation by its hash, and where it was included. `null` when the bundler does not know it.
 * One that is pending is `null` too for some bundlers, and has no block for the others.
 */
export const getUserOperationByHash = Method.make<[hash: _]>()(
  "eth_getUserOperationByHash",
  [Hash.schema],
  Schema.NullOr(UserOperation.foundSchema),
);

/** What became of an operation. `null` until it is in a block. */
export const getUserOperationReceipt = Method.make<[hash: _]>()(
  "eth_getUserOperationReceipt",
  [Hash.schema],
  Schema.NullOr(UserOperation.receiptSchema),
);

// --- what the bundler takes -----------------------------------------------

/** The entry points the bundler sends operations to, the one it prefers first. */
export const supportedEntryPoints = Method.make()(
  "eth_supportedEntryPoints",
  [],
  Schema.Array(Address.wireSchema),
);

/** The fees Alto, the bundler of Pimlico, takes now, at three speeds. No standard has it. */
export const pimlicoGasPrice = Method.make()(
  "pimlico_getUserOperationGasPrice",
  [],
  Schema.Struct({
    slow: UserOperation.feesSchema,
    standard: UserOperation.feesSchema,
    fast: UserOperation.feesSchema,
  }),
);

/**
 * The fees Rundler, the bundler of Alchemy, takes now: the least it accepts, and what it
 * suggests, which leaves room for the base fee to rise. No standard has it.
 */
export const rundlerGasPrice = Method.make()(
  "rundler_getUserOperationGasPrice",
  [],
  Schema.Struct({ suggested: UserOperation.feesSchema }),
);
