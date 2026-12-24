/** What a signer finds while it estimates, before anything is signed. */
import { Data } from "effect";
import type { RpcError } from "../errors/RpcError.ts";
import type * as Hex from "../primitives/Hex.ts";

/**
 * A call would revert: nothing was sent. The revert data is as the node gave
 * it, for `Tx.submit` to read with the errors of that call.
 */
class EstimateReverted extends Data.TaggedError("EstimateReverted")<{
  /**
   * Which call: its index among those submitted, from 0. Absent when what estimates them as one
   * does not say.
   */
  readonly call?: number;
  readonly data: Hex.Hex | undefined;
  /** The answer, when it holds no data: its words are all there is. */
  readonly cause?: RpcError;
}> {
  override get message(): string {
    const call = this.call === undefined ? "A call" : `The call at index ${this.call}`;
    return `${call} would revert`;
  }
}

export { EstimateReverted as Reverted };
