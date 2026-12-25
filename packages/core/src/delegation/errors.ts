import { Data } from "effect";
import type * as Address from "../primitives/Address.ts";

/**
 * The chain would pass over the authorization and say nothing, or it is for another contract than
 * the one asked about. Exported as `Delegation.Skipped`.
 * It is no Schema: `Err.schema(Delegation.Skipped)` is its Schema.
 */
export class DelegationSkipped extends Data.TaggedError("DelegationSkipped")<{
  /**
   * - `Chain`: it is signed for another chain
   * - `Signature`: nobody signed it
   * - `Delegate`: it is for another contract than the `delegate` of the options
   * - `Code`: the account is a contract
   * - `Nonce`: the account is not at its nonce
   */
  readonly reason:
    | { readonly _tag: "Chain" }
    | { readonly _tag: "Nonce" }
    | { readonly _tag: "Code" }
    | { readonly _tag: "Delegate" }
    | { readonly _tag: "Signature" };
  /** The account that signed it. Left out when the signature gives none. */
  readonly authority?: Address.Address;
  readonly message: string;
}> {}
