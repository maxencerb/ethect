import { Data } from "effect";
import type * as Address from "../../primitives/Address.ts";

/**
 * The token, or the account, has no permit that would work: an approval in a transaction is the
 * way back. Exported as `Permit.Unsupported`. It is no Schema: `Err.schema(Permit.Unsupported)`
 * is its Schema.
 */
export class PermitUnsupported extends Data.TaggedError("PermitUnsupported")<{
  /**
   * - `"none"`: the token has no permit, as USDT and WETH
   * - `"other"`: it has one of its own, as DAI on mainnet
   * - `"domain"`: nobody knows which domain it checks a signature with, as UNI
   * - `"signature"`: the account is a contract, and a permit takes the signature of a key
   */
  readonly reason: "none" | "other" | "domain" | "signature";
  readonly token: Address.Address;
  readonly message: string;
}> {}
