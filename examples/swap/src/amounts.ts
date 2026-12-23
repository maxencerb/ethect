import { BigDecimal, Option } from "effect";

/** Units to text: `1500000n` at 6 decimals is "1.5". Six digits at most, never rounded up. */
export const show = (units: bigint, decimals: number) => {
  const amount = BigDecimal.make(units, decimals);
  const rounded = BigDecimal.round(amount, { scale: 6, mode: "floor" });
  return units > 0n && BigDecimal.isZero(rounded) ? "<0.000001" : BigDecimal.format(rounded);
};

/** Text to units: "1.5" at 6 decimals is `1500000n`. `undefined` when it is no amount of the token. */
export const parse = (text: string, decimals: number) => {
  const typed = text.trim().replace(",", ".");
  // What a person types: digits, and a point. `BigDecimal` alone also reads "1e3".
  if (!/^(\d+\.?\d*|\.\d+)$/.test(typed)) return undefined;
  const amount = Option.getOrUndefined(BigDecimal.fromString(typed));
  if (amount === undefined || BigDecimal.normalize(amount).scale > decimals) return undefined;
  return BigDecimal.scale(amount, decimals).value;
};
