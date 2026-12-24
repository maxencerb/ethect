/** The most digits that `show` gives after the point. */
const DIGITS = 2;

// Until the library writes amounts: `BigDecimal.format` gives `1.5e+0` for one with 16 decimals.
/** Units as text, every digit: `1500000n` with 6 decimals is `1.5`. */
export const exact = (units: bigint, decimals: number): string => {
  const text = units.toString().padStart(decimals + 1, "0");
  const point = text.length - decimals;
  const fraction = text.slice(point).replace(/0+$/, "");
  return fraction ? `${text.slice(0, point)}.${fraction}` : text.slice(0, point);
};

/** Units as a person reads them: `52,000,000.5`, never rounded up. */
export const show = (units: bigint, decimals: number): string => {
  const [whole = "0", fraction = ""] = exact(units, decimals).split(".");
  const kept = fraction.slice(0, DIGITS).replace(/0+$/, "");
  if (units > 0n && whole === "0" && kept === "") return `<0.${"1".padStart(DIGITS, "0")}`;
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ",");
  return kept ? `${grouped}.${kept}` : grouped;
};

/** What was typed, in units. Nothing when it is no amount of the token: `0`, `1,5`, `1e3`. */
export const parse = (text: string, decimals: number): bigint | undefined => {
  const typed = /^(\d*)\.?(\d*?)0*$/.exec(text.trim());
  const [, whole = "", fraction = ""] = typed ?? [];
  if (fraction.length > decimals) return undefined;
  return BigInt(whole + fraction.padEnd(decimals, "0")) || undefined;
};

/** A rate as a percentage: `0.0533` is `5.33%`. */
export const percent = (rate: number): string => `${(rate * 100).toFixed(2)}%`;
