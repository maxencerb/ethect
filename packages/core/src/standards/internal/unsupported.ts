import { Data } from "effect";
import type * as Address from "../../primitives/Address.ts";

/**
 * The token, or the account, has no permit that would work: an approval in a transaction is the
 * way back. Exported as `Permit.Unsupported`. It is no Schema: `Err.schema(Permit.Unsupported)`
 * is its Schema.
 */
export class PermitUnsupported extends Data.TaggedError("PermitUnsupported")<{
  /**
   * - `"none"`: the token has no permit, as USDT and WETH, or none that can be read
   * - `"other"`: it has one of its own, as DAI on mainnet
   * - `"domain"`: nobody knows which domain it checks a signature with, as UNI
   * - `"signature"`: the account is a contract, or the token refuses what it signed
   */
  readonly reason: "none" | "other" | "domain" | "signature";
  readonly token: Address.Address;
  readonly message: string;
}> {}

/**
 * The end that was asked for is a mistake of the program, and an approval would hide it.
 * Exported as `Permit.DeadlineError`. It is no Schema: `Err.schema(Permit.DeadlineError)` is
 * its Schema.
 */
export class PermitDeadlineError extends Data.TaggedError("PermitDeadlineError")<{
  /**
   * - `"past"`: the deadline is over on the clock of the chain
   * - `"milliseconds"`: it is a time in milliseconds, which is 55,000 years away in seconds
   * - `"clock"`: the time of the chain could not be read, and `expiresIn` counts from it
   */
  readonly reason: "past" | "milliseconds" | "clock";
  readonly message: string;
}> {}
