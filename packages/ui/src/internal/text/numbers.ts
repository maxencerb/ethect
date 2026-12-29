import { Address, Amount } from "@ethect/core";
import type { Network } from "../data.ts";
import type { Language } from "./language.ts";

/** What is shown of an amount: this many digits that matter, and the whole part whole. */
const DIGITS = 6;
const LEAST = 10 ** -DIGITS;

/**
 * An amount and its currency, written for the reader: `1,204,332.5 ETH`. What is left out is cut and
 * never rounded up, and an amount that is too small to be shown is less than the least one that is.
 */
export const amount = (
  { locale }: Language,
  wei: bigint,
  { decimals, symbol }: Pick<Network, "decimals" | "symbol">,
): string => {
  const written = Amount.format(wei, decimals);
  const [whole = "", fraction = ""] = written.split(".");
  const room = whole === "0" ? DIGITS : Math.max(0, DIGITS - whole.length);
  const kept = `${whole}.${fraction.slice(0, room)}0` as `${number}`;
  const isTiny = wei > 0n && Number(kept) === 0;
  const shown = new Intl.NumberFormat(locale, { maximumFractionDigits: DIGITS }).format(
    isTiny ? LEAST : kept,
  );
  return `${isTiny ? "<" : ""}${shown} ${symbol}`;
};

/** An address as people compare it, its first and its last characters: `0xf39F…2266`. */
export const inShort = (address: Address.Address): string => {
  const whole = Address.checksum(address);
  return `${whole.slice(0, 6)}…${whole.slice(-4)}`;
};
