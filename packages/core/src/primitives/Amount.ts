/**
 * Amounts as people write them, and as a contract holds them: `"1.5"` and `1500000n`, for a
 * token of 6 decimals. Text and `bigint` alone: arithmetic on prices is `BigDecimal`'s, from
 * `effect`.
 */
import { Effect, Result, Schema, SchemaIssue, SchemaTransformation } from "effect";
import { typed } from "../internal/quoted.ts";
import { AmountError } from "./errors.ts";

export { AmountError as Error } from "./errors.ts";

/** One ether in wei, as Solidity's `1 ether`: `Amount.ether / 100n` is 0.01 ether. */
export const ether: bigint = 1_000_000_000_000_000_000n;

/** One gwei in wei, as Solidity's `1 gwei`: `2n * Amount.gwei`, for a fee. */
export const gwei: bigint = 1_000_000_000n;

/** `type(uint256).max`: as an allowance, one that never runs out in practice. */
export const maxUint256: bigint = (1n << 256n) - 1n;

/** The most decimals a token can say it has: `decimals()` is a `uint8`. */
const MOST_DECIMALS = 255;

/**
 * Whether a token can have that many decimals. One that comes from data may be missing, or a text.
 */
const isDecimals = (decimals: number): boolean =>
  Number.isInteger(decimals) && decimals >= 0 && decimals <= MOST_DECIMALS;

/** What is said of decimals that no token has. */
const noDecimals = (decimals: number): string => {
  const got = typeof decimals === "number" ? decimals : `a value of type ${typeof decimals}`;
  return `Expected the decimals of a token, a whole number from 0 to ${MOST_DECIMALS}, got ${got}`;
};

/** Digits without the zeros they end with. One pass from the end: a text may hold a million. */
const trimmedEnd = (digits: string): string => {
  let end = digits.length;
  while (digits.charCodeAt(end - 1) === 48) end--;
  return digits.slice(0, end);
};

/** The longest text a message quotes: more than an amount a person types. */
const QUOTED = 24;

// digits, with one point at most: `1`, `1.5`, `1.` and `.5`. A point alone is told apart after
const WRITTEN = /^(-?)([0-9]*)(?:\.([0-9]*))?$/;

/** {@link parse} as a `Result`: for a form that is checked at each key. */
export const parseResult = (text: string, decimals: number): Result.Result<bigint, AmountError> => {
  const refused = (reason: AmountError["reason"], message: string) =>
    Result.fail(new AmountError({ reason, value: text, message }));
  if (!isDecimals(decimals)) return refused({ _tag: "InvalidDecimals" }, noDecimals(decimals));
  // a number out of a JSON body: it may have lost digits already
  if (typeof text !== "string") {
    return refused({ _tag: "NotANumber" }, `Expected an amount as text, got ${typed(text)}`);
  }
  const trimmed = text.trim();
  if (trimmed === "") return refused({ _tag: "Empty" }, "Expected an amount, got no text");
  const [, sign, whole = "", written = ""] = WRITTEN.exec(trimmed) ?? [];
  if (whole === "" && written === "") {
    return refused(
      { _tag: "NotANumber" },
      `Expected an amount such as 1250.5, got ${typed(trimmed, QUOTED)}`,
    );
  }
  if (sign === "-")
    return refused(
      { _tag: "Negative" },
      `Expected an amount with no minus sign, got ${typed(trimmed, QUOTED)}`,
    );
  // zeros at the end take no place: 1.50 is an amount of a token of one decimal
  const fraction = trimmedEnd(written);
  return fraction.length > decimals
    ? refused(
        { _tag: "TooManyDecimals" },
        `Expected ${decimals} ${decimals === 1 ? "decimal" : "decimals"} at most, got ${typed(trimmed, QUOTED)}`,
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
 * The units of an amount written in the source, such as the most a program may spend: read as
 * {@link parse} reads it. What is no amount **throws** the `Amount.Error`, when the module loads.
 * Text a person typed goes through {@link parse}.
 */
export const parseUnsafe = (text: string, decimals: number): bigint =>
  Result.getOrThrow(parseResult(text, decimals));

/**
 * Units as decimal text: `1500000n` at 6 decimals is `"1.5"`. There is no exponent, no zero at
 * the end and no separator, so `Intl.NumberFormat` takes it as it is, for the thousands of a
 * language. That one keeps 3 digits after the point and rounds, up as well as down, unless it is
 * told `roundingMode: "trunc"`.
 *
 * `digits` keeps that many after the point and cuts the rest, toward zero: nobody is shown more
 * than they hold, and a negative amount is shown closer to zero than it is. Below one, they count
 * from the first digit that is not zero: with one digit or more, `"0"` is said of zero alone.
 *
 * It never fails: with units that are no `bigint`, or decimals that are no whole number from 0 to
 * 255, it gives `"NaN"`, which no reader takes for an amount.
 */
export const format = (
  units: bigint,
  decimals: number,
  options?: { readonly digits?: number },
): `${number}` => {
  // the type is that of a text `Number` reads: the one it has for no number is not in it
  if (typeof units !== "bigint" || !isDecimals(decimals)) return "NaN" as `${number}`;
  const kept = options?.digits;
  const digits = (units < 0n ? -units : units).toString().padStart(decimals + 1, "0");
  const point = digits.length - decimals;
  const whole = digits.slice(0, point);
  let first = point;
  if (whole === "0") while (digits.charCodeAt(first) === 48) first++;
  // a number of digits that is no count cuts nothing
  const end = kept !== undefined && isDecimals(kept) ? first + kept : undefined;
  const fraction = trimmedEnd(digits.slice(point, end));
  const shown = `${whole}${fraction && `.${fraction}`}`;
  // what is dropped can leave nothing: no minus sign before a zero
  return (units < 0n && /[1-9]/.test(shown) ? `-${shown}` : shown) as `${number}`;
};

/** The type {@link schema} gives, under a name: the types built on it stay short. */
export interface schema extends Schema.decodeTo<Schema.BigInt, Schema.String> {}

/**
 * Schema for an amount as text, for a token of these decimals: `"1.5"` at 6 decimals decodes to
 * `1500000n`, and is written back as {@link format} writes it. For a `Config`, a form, or an
 * HTTP API.
 *
 * ```ts
 * Config.schema(Amount.schema(9), "MAX_FEE_GWEI"); // Config<bigint>
 * ```
 *
 * It reads what {@link parse} reads, and its failure says the `message` of that one. What has no
 * text that is read back is not written: a negative amount, or any with decimals that no token has.
 */
export const schema = (decimals: number): schema =>
  Schema.String.pipe(
    Schema.decodeTo(
      Schema.BigInt.check(Schema.isGreaterThanOrEqualToBigInt(0n)),
      SchemaTransformation.transformEffect<bigint, string>({
        decode: (text) =>
          Effect.mapError(
            parse(text, decimals),
            ({ message }) => new SchemaIssue.InvalidValue({ message }, text),
          ),
        encode: (units) =>
          isDecimals(decimals)
            ? Effect.succeed(format(units, decimals))
            : Effect.fail(new SchemaIssue.InvalidValue({ message: noDecimals(decimals) }, units)),
      }),
    ),
  );
