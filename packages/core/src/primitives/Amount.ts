/**
 * Amounts as people write them, and as a contract holds them: `"1.5"` and `1500000n`, for a
 * token of 6 decimals. Text and `bigint` alone: arithmetic on prices is `BigDecimal`'s, from
 * `effect`.
 */
import { Data, Effect, Result } from "effect";

/** Text that is no amount of a token. `message` can be shown beside the field it was typed in. */
export class AmountError extends Data.TaggedError("AmountError")<{
  /**
   * - `"Empty"`: no text, or spaces alone
   * - `"NotANumber"`: more than digits and one point, such as `1,5` or `1e6`
   * - `"Negative"`: a minus sign, then a number
   * - `"TooManyDecimals"`: a digit the token has no place for
   */
  readonly reason: "Empty" | "NotANumber" | "Negative" | "TooManyDecimals";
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

/** A number of decimals. What is no such count is read as 0: an amount is then whole units. */
const countOf = (decimals: number): number =>
  Number.isInteger(decimals) && decimals > 0 ? Math.min(decimals, MOST_DECIMALS) : 0;

// digits, with one point at most: `1`, `1.5`, `1.` and `.5`. A point alone is told apart after
const WRITTEN = /^(-?)([0-9]*)(?:\.([0-9]*))?$/;

/** {@link parse} as a `Result`: for a form that is checked at each key. */
export const parseResult = (text: string, decimals: number): Result.Result<bigint, AmountError> => {
  const refused = (reason: AmountError["reason"], message: string) =>
    Result.fail(new AmountError({ reason, value: text, message }));
  const trimmed = text.trim();
  if (trimmed === "") return refused("Empty", "Expected an amount, got no text");
  const [, sign, whole = "", written = ""] = WRITTEN.exec(trimmed) ?? [];
  if (whole === "" && written === "") {
    return refused("NotANumber", `Expected an amount such as 1250.5, got ${trimmed}`);
  }
  if (sign === "-")
    return refused("Negative", `Expected an amount with no minus sign, got ${trimmed}`);
  const most = countOf(decimals);
  // zeros at the end take no place: 1.50 is an amount of a token of one decimal
  const fraction = written.replace(/0+$/, "");
  return fraction.length > most
    ? refused("TooManyDecimals", `Expected ${most} decimals at most, got ${trimmed}`)
    : Result.succeed(BigInt(`${whole}${fraction.padEnd(most, "0")}`));
};

/**
 * The units of an amount written in decimals: `"1.5"` at 6 decimals is `1500000n`.
 *
 * It reads digits with one point at most, `"1."` and `".5"` included, and spaces around them. A
 * sign, an exponent, a separator and a digit the token has no place for are refused: nothing is
 * rounded.
 */
export const parse = (text: string, decimals: number): Effect.Effect<bigint, AmountError> =>
  Effect.fromResult(parseResult(text, decimals));

/**
 * Units as decimal text: `1500000n` at 6 decimals is `"1.5"`. There is no exponent, no zero at
 * the end and no separator, so `Intl.NumberFormat` takes it as it is, for the thousands of a
 * language.
 *
 * `digits` keeps that many after the point and drops the rest. An amount is never rounded up:
 * nobody is shown more than they hold.
 */
export const format = (
  units: bigint,
  decimals: number,
  options?: { readonly digits?: number },
): `${number}` => {
  const places = countOf(decimals);
  const digits = (units < 0n ? -units : units).toString().padStart(places + 1, "0");
  const point = digits.length - places;
  const fraction = digits
    .slice(point)
    .slice(0, options?.digits === undefined ? places : countOf(options.digits))
    .replace(/0+$/, "");
  const shown = `${digits.slice(0, point)}${fraction && `.${fraction}`}`;
  // what is dropped can leave nothing: no minus sign before a zero
  return (units < 0n && /[1-9]/.test(shown) ? `-${shown}` : shown) as `${number}`;
};
