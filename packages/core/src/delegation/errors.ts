import { Data } from "effect";
import type * as Address from "../primitives/Address.ts";

/**
 * The chain would pass over the authorization, and say nothing. Exported as `Delegation.Skipped`.
 * It is no Schema: `Err.schema(Delegation.Skipped)` is its Schema.
 */
export class DelegationSkipped extends Data.TaggedError("DelegationSkipped")<{
  /**
   * - `"chain"`: it is signed for another chain
   * - `"signature"`: nobody signed it
   * - `"code"`: the account is a contract
   * - `"nonce"`: the account is not at its nonce
   */
  readonly reason: "chain" | "nonce" | "code" | "signature";
  /** The account that signed it. Left out when the signature gives none. */
  readonly authority?: Address.Address;
  readonly message: string;
}> {}
