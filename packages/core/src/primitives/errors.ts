import { Data } from "effect";

/**
 * Text that is no amount of a token, or decimals no token has. Exported as `Amount.Error`.
 * `message` can be shown beside the field the text was typed in, and logged: it quotes a text of 24
 * characters at most, and says the length of a longer one, which can be a private key in the wrong
 * field. A character that does not show is written as its code.
 */
export class AmountError extends Data.TaggedError("AmountError")<{
  /**
   * - `Empty`: no text, or spaces alone
   * - `NotANumber`: more than digits and one point, such as `1,5` or `1e6`
   * - `Negative`: a minus sign, then a number
   * - `TooManyDecimals`: a digit the token has no place for
   * - `InvalidDecimals`: decimals that are no whole number from 0 to 255, whatever the text
   */
  readonly reason:
    | { readonly _tag: "Empty" }
    | { readonly _tag: "NotANumber" }
    | { readonly _tag: "Negative" }
    | { readonly _tag: "TooManyDecimals" }
    | { readonly _tag: "InvalidDecimals" };
  /**
   * The text, as it was given, for a form that shows it. It may hold what was typed by mistake,
   * such as a private key, so do not log it.
   */
  readonly value: string;
  readonly message: string;
}> {}
