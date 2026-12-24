/**
 * The error of an app opened in Safe{Wallet}, exported by `@ethect/core/safe` as
 * `SafeApp.Error`. It is declared here, out of `safe/`, so that `Err.schema` knows it with
 * nothing of the Safe in the main entry point.
 */
import { Data } from "effect";
import type { CodecError } from "../errors/CodecError.ts";

/**
 * The page around did not give what it was asked for.
 *
 * - `Outside`: the page is in no Safe, as far as is known, or in another one than the account
 *   that sent what it was asked about.
 * - `NoAnswer`: it is, and this question was not answered in time.
 * - `Refused`: the answer is an error, whose text is its `answer`.
 * - `Unreadable`: the answer has another shape. The `CodecError` holds it, as its `value`.
 *
 * It is no Schema: `Err.schema(SafeApp.Error)` is its Schema. `new` checks nothing, and never
 * throws.
 */
export class SafeAppError extends Data.TaggedError("SafeAppError")<{
  readonly reason:
    | { readonly _tag: "Outside" }
    | { readonly _tag: "NoAnswer" }
    | {
        readonly _tag: "Refused";
        /** The text the page around refused with: `"Transaction was rejected"`. */
        readonly answer?: string;
      }
    | { readonly _tag: "Unreadable" };
  readonly message: string;
  readonly cause?: CodecError;
}> {}
