/** What the ways of simulating share: what they are asked, and what they answer. */
import { Data } from "effect";
import type * as Call from "../../call/Call.ts";
import type { RpcError } from "../../errors/RpcError.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import type * as Authorization from "../../rpc/shapes/chain/Authorization.ts";
import type * as BlockOverride from "../../rpc/shapes/execution/BlockOverride.ts";
import type * as Log from "../../rpc/shapes/chain/Log.ts";
import type * as StateOverride from "../../rpc/shapes/execution/StateOverride.ts";
import type * as TransactionRequest from "../../rpc/shapes/execution/TransactionRequest.ts";

/**
 * What is simulated: the calls as transactions carry them, their sender, and the state and the
 * block they run on.
 */
export interface Simulated {
  readonly from: Address.Address;
  readonly calls: ReadonlyArray<Call.Encoded>;
  readonly block: BlockId.BlockId;
  readonly stateOverride: StateOverride.StateOverride | undefined;
  readonly blockOverride: BlockOverride.BlockOverride | undefined;
  /** What the first transaction carries: the accounts that take code before the calls run. */
  readonly authorizationList?: Authorization.List | undefined;
  /** Whether ether that moves is logged, as a token's `Transfer` is. */
  readonly traceTransfers?: boolean;
}

/** What one call did. */
export interface Outcome {
  readonly success: boolean;
  /** What it returned, or what it reverted with. */
  readonly data: Hex.Hex;
  /** What the node said of a call that failed and did not revert, when it said something. */
  readonly cause?: RpcError;
  /** What it logged, from the one way that says it. A call that failed logged nothing. */
  readonly logs?: ReadonlyArray<Log.Log>;
}

/** What a node answered: an outcome per call, up to the first that failed at least. */
export interface Answer {
  readonly outcomes: ReadonlyArray<Outcome>;
  /** A gas limit for each call as its own transaction, from the one way that measures it. */
  readonly gas: ReadonlyArray<bigint> | undefined;
  /** The code of the sender at the block, when it was asked on the way. */
  readonly senderCode?: Hex.Hex;
}

/**
 * The calls cannot be run this way. `why` ends the sentence "The calls cannot
 * be simulated: …", and holds what the node answered when it said something.
 */
export class NotServed extends Data.TaggedError("NotServed")<{
  readonly why: string;
  /** Whether the node said so of the way itself, and not of these calls: it may be remembered. */
  readonly lasting: boolean;
}> {}

/** One call as a node is asked to run it. */
export const transaction = (
  from: Address.Address,
  { to, data, value }: Call.Encoded,
  authorizationList?: Authorization.List,
): TransactionRequest.TransactionRequest => ({
  from,
  data,
  value,
  ...(to && { to }),
  ...(authorizationList && { authorizationList }),
});
