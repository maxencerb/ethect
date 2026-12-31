import { Data } from "effect";
import type { Fields } from "./Siwe.ts";

/**
 * Text that is no sign-in message, or fields that make none. Exported as
 * `Siwe.Malformed`.
 */
export class SiweMalformed extends Data.TaggedError("SiweMalformed")<{
  /**
   * The field that is not as EIP-4361 writes it. `"message"`: the lines around the fields, or
   * the text as a whole. `"signature"`: what came with it is no signature. `"timeout"`: the one of
   * `Siwe.signIn` is no duration.
   */
  readonly field: keyof Fields | "version" | "message" | "signature" | "timeout";
  readonly message: string;
}> {}

/** A sign-in message that is well formed, and that is not accepted. Exported as `Siwe.Refused`. */
export class SiweRefused extends Data.TaggedError("SiweRefused")<{
  /**
   * The rule that failed:
   *
   * - `Domain`, `Scheme`, `Uri`, `Address`, `Statement`: another one than expected
   * - `Chain`: another chain than expected, or no key signed it and the transport is on another
   *   chain than the message, so a contract cannot be asked
   * - `Expired`, `NotYetValid`: at or past its expiration time, or before its `notBefore`
   * - `Signature`: the account did not sign the message
   * - `Nonce`: never given, given too long ago, or used already
   */
  readonly reason:
    | { readonly _tag: "Domain" }
    | { readonly _tag: "Scheme" }
    | { readonly _tag: "Uri" }
    | { readonly _tag: "Address" }
    | { readonly _tag: "Chain" }
    | { readonly _tag: "Statement" }
    | { readonly _tag: "Expired" }
    | { readonly _tag: "NotYetValid" }
    | { readonly _tag: "Signature" }
    | { readonly _tag: "Nonce" };
  readonly message: string;
}> {}

/**
 * The store of the nonces did not answer: nothing is known of the nonce. Exported as
 * `Siwe.NoncesError`.
 */
export class SiweNoncesError extends Data.TaggedError("SiweNoncesError")<{
  readonly message: string;
  /** What the store failed with. */
  readonly cause: unknown;
}> {}

/**
 * What is no ReCap, or a message that does not say what its ReCap grants. Exported as
 * `Recap.Error`.
 */
export class RecapError extends Data.TaggedError("RecapError")<{
  readonly message: string;
}> {}
