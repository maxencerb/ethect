import { Data } from "effect";

/**
 * Text that is no amount of a token, or decimals no token has. Exported as `Amount.Error`.
 * `message` can be shown beside the field the text was typed in: a long text is cut there, and a
 * character that does not show is written as its code.
 */
export class AmountError extends Data.TaggedError("AmountError")<{
  /**
   * - `"Empty"`: no text, or spaces alone
   * - `"NotANumber"`: more than digits and one point, such as `1,5` or `1e6`
   * - `"Negative"`: a minus sign, then a number
   * - `"TooManyDecimals"`: a digit the token has no place for
   * - `"InvalidDecimals"`: decimals that are no whole number from 0 to 255, whatever the text
   */
  readonly reason: "Empty" | "NotANumber" | "Negative" | "TooManyDecimals" | "InvalidDecimals";
  /** The text, as it was given. */
  readonly value: string;
  readonly message: string;
}> {}
