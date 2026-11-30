import type { Effect } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import type { AsCalls, Calls, ErrorsOf, Input, Results } from "../../internal/calls.ts";
import { todo } from "../../internal/todo.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import type * as StateOverride from "../../rpc/shapes/execution/StateOverride.ts";
import type * as Transport from "../../transport/service.ts";
import type { TxReverted, TxUnsupported } from "../errors.ts";

/** How calls are simulated. */
export interface SimulateOptions {
  /** The sender of every call. */
  readonly from?: Address.Address;
  readonly block?: BlockId.BlockId;
  readonly stateOverride?: StateOverride.StateOverride;
  /**
   * - `"override"`: one `eth_call`, the sender's code replaced by an executor for its duration
   * - `"simulateV1"`: `eth_simulateV1`. The only one that gives a gas limit per call
   *
   * Default: the first the node serves.
   */
  readonly method?: "override" | "simulateV1";
}

/** What simulated calls did. */
export interface Simulation<C extends Calls> {
  /** What each call returned, typed by its function. */
  readonly results: Results<C>;
  /** A gas limit for each call as its own transaction. Only from `eth_simulateV1`. */
  readonly gas: ReadonlyArray<bigint> | undefined;
}

/** Runs the calls in order, each seeing the ones before it. Sends nothing, needs no signer. */
export const simulate: <const I extends Input>(
  calls: I,
  options?: SimulateOptions,
) => Effect.Effect<
  Simulation<AsCalls<I>>,
  TxReverted<ErrorsOf<AsCalls<I>>> | TxUnsupported | AbiError | Transport.Error,
  Transport.Transport
> = () => todo("Tx.simulate");
