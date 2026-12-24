/**
 * Amounts as people write them, and as a contract holds them: `"1.5"` and `1500000n`, for a
 * token of 6 decimals. Text and `bigint` alone: arithmetic on prices is `BigDecimal`'s, from
 * `effect`.
 */
import { Data, Effect, Result } from "effect";

/**
 * Text that is no amount of a token, or decimals no token has. `message` can be shown beside the
 * field the text was typed in: a long text is cut there, and a character that does not show is
 * written as its code.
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
export { AmountError as Error };

/** One ether in wei, as Solidity's `1 ether`: `Amount.ether / 100n` is 0.01 ether. */
export const ether: bigint = 1_000_000_000_000_000_000n;

/** One gwei in wei, as Solidity's `1 gwei`: `2n * Amount.gwei`, for a fee. */
export const gwei: bigint = 1_000_000_000n;

/** `type(uint256).max`: as an allowance, one that never runs out in practice. */
export const maxUint256: bigint = (1n << 256n) - 1n;

/** The most decimals a token can say it has: `decimals()` is a `uint8`. */
const MOST_DECIMALS = 255;

/** Whether a token can have that many decimals. One that comes from data may be missing, or a text. */
const isDecimals = (decimals: number): boolean =>
  Number.isInteger(decimals) && decimals >= 0 && decimals <= MOST_DECIMALS;

/** Digits without the zeros they end with. One pass from the end: a text may hold a million. */
const trimmedEnd = (digits: string): string => {
  let end = digits.length;
  while (digits.charCodeAt(end - 1) === 48) end--;
  return digits.slice(0, end);
};

/** How much of a text a message quotes. */
const QUOTED = 40;

/** What does not show in a text: a control, a space of no width, half a character. */
const HIDDEN = /\p{C}/gu;

/** A text as a message quotes it. */
const quoted = (text: string): string => {
  const start = text.length > QUOTED ? `${text.slice(0, QUOTED)}…` : text;
  return start.replace(
    HIDDEN,
    (hidden) => `<U+${hidden.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}>`,
  );
};

// digits, with one point at most: `1`, `1.5`, `1.` and `.5`. A point alone is told apart after
const WRITTEN = /^(-?)([0-9]*)(?:\.([0-9]*))?$/;

/** {@link parse} as a `Result`: for a form that is checked at each key. */
export const parseResult = (text: string, decimals: number): Result.Result<bigint, AmountError> => {
  const refused = (reason: AmountError["reason"], message: string) =>
    Result.fail(new AmountError({ reason, value: text, message }));
  if (!isDecimals(decimals)) {
    const got = typeof decimals === "number" ? decimals : `a value of type ${typeof decimals}`;
    return refused(
      "InvalidDecimals",
      `Expected the decimals of a token, a whole number from 0 to ${MOST_DECIMALS}, got ${got}`,
    );
  }
  const trimmed = text.trim();
  if (trimmed === "") return refused("Empty", "Expected an amount, got no text");
  const [, sign, whole = "", written = ""] = WRITTEN.exec(trimmed) ?? [];
  if (whole === "" && written === "") {
    return refused("NotANumber", `Expected an amount such as 1250.5, got ${quoted(trimmed)}`);
  }
  if (sign === "-")
    return refused("Negative", `Expected an amount with no minus sign, got ${quoted(trimmed)}`);
  // zeros at the end take no place: 1.50 is an amount of a token of one decimal
  const fraction = trimmedEnd(written);
  return fraction.length > decimals
    ? refused(
        "TooManyDecimals",
        `Expected ${decimals} ${decimals === 1 ? "decimal" : "decimals"} at most, got ${quoted(trimmed)}`,
      )
    : Result.succeed(BigInt(`${whole}${fraction.padEnd(decimals, "0")}`));
};

/**
 * The units of an amount written in decimals: `"1.5"` at 6 decimals is `1500000n`.
 *
 * It reads digits with one point at most, `"1."` and `".5"` included, and spaces around them. The
 * point is always the decimal mark, whatever the language of who types: `"1.234"` is 1.234 where
 * people write 1.234 for a thousand too. A sign, an exponent, a comma and a digit the token has no
 * place for are refused: nothing is rounded. Decimals that are no whole number from 0 to 255, such
 * as the `NaN` of a field that is missing, are refused as well.
 */
export const parse = (text: string, decimals: number): Effect.Effect<bigint, AmountError> =>
  Effect.fromResult(parseResult(text, decimals));

/**
 * Units as decimal text: `1500000n` at 6 decimals is `"1.5"`. There is no exponent, no zero at
 * the end and no separator, so `Intl.NumberFormat` takes it as it is, for the thousands of a
 * language. That one keeps 3 digits after the point and rounds, up as well as down, unless it is
 * told `roundingMode: "trunc"`.
 *
 * `digits` keeps that many after the point and cuts the rest, toward zero: nobody is shown more
 * than they hold, and a negative amount is shown closer to zero than it is.
 *
 * It never fails: with decimals that are no whole number from 0 to 255 it gives `"NaN"`, which no
 * reader takes for an amount.
 */
export const format = (
  units: bigint,
  decimals: number,
  options?: { readonly digits?: number },
): `${number}` => {
  // the type is that of a text `Number` reads: the one it has for no number is not in it
  if (!isDecimals(decimals)) return "NaN" as `${number}`;
  const kept = options?.digits;
  const digits = (units < 0n ? -units : units).toString().padStart(decimals + 1, "0");
  const point = digits.length - decimals;
  // a number of digits that is no count cuts nothing
  const end = kept !== undefined && isDecimals(kept) ? point + kept : undefined;
  const fraction = trimmedEnd(digits.slice(point, end));
  const shown = `${digits.slice(0, point)}${fraction && `.${fraction}`}`;
  // what is dropped can leave nothing: no minus sign before a zero
  return (units < 0n && /[1-9]/.test(shown) ? `-${shown}` : shown) as `${number}`;
};
