import { BigDecimal, Option } from "effect";

/** Units as text: two digits at most, never rounded up, `52,000,000.5`. */
export const show = (units: bigint, decimals: number): string => {
  const rounded = BigDecimal.round(BigDecimal.make(units, decimals), { scale: 2, mode: "floor" });
  const [whole = "0", fraction] = BigDecimal.format(rounded).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ",");
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
};

/** Units as text, every digit: what goes in an input. */
export const exact = (units: bigint, decimals: number): string =>
  BigDecimal.format(BigDecimal.make(units, decimals));

/** What was typed, in units. Nothing when it is no amount of the token. */
export const parse = (text: string, decimals: number): bigint | undefined => {
  const amount = Option.getOrUndefined(BigDecimal.fromString(text.trim()));
  if (amount === undefined || !BigDecimal.isPositive(amount)) return undefined;
  if (BigDecimal.normalize(amount).scale > decimals) return undefined;
  return BigDecimal.scale(amount, decimals).value;
};

/** A rate as a percentage: `0.0533` is `5.33%`. */
export const percent = (rate: number): string => `${(rate * 100).toFixed(2)}%`;
