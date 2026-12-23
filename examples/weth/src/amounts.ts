import { BigDecimal, Option } from "effect";

const DECIMALS = 18; // ether, and wrapped ether

/** Wei as text: four digits at most, never rounded up. */
export const show = (wei: bigint): string =>
  BigDecimal.format(BigDecimal.round(BigDecimal.make(wei, DECIMALS), { scale: 4, mode: "floor" }));

/** What was typed, in wei. Nothing when it is no amount of ether. */
export const parse = (text: string): bigint | undefined => {
  const amount = Option.getOrUndefined(BigDecimal.fromString(text.trim()));
  if (amount === undefined || !BigDecimal.isPositive(amount)) return undefined;
  if (BigDecimal.normalize(amount).scale > DECIMALS) return undefined;
  return BigDecimal.scale(amount, DECIMALS).value;
};
