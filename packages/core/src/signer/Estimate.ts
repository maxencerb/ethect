/** What a signer finds while it estimates, before anything is signed. */
import { Data } from "effect";
import type * as Hex from "../primitives/Hex.ts";

/**
 * A call would revert: nothing was sent. The revert data is as the node gave
 * it, for `Tx.submit` to read with the errors of that call.
 */
class EstimateReverted extends Data.TaggedError("EstimateReverted")<{
  /** Which call, by its place among those submitted. */
  readonly call: number;
  readonly data: Hex.Hex | undefined;
}> {
  override get message(): string {
    return `The call at index ${this.call} would revert`;
  }
}

export { EstimateReverted as Reverted };
