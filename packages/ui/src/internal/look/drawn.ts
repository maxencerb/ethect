import { Redacted } from "effect";
import { addressOf } from "./icons.ts";
import { rowsOf } from "./qr.ts";

/** Around a code, so that a camera finds where it ends. */
export const MARGIN = 4;

/**
 * The picture of a code to scan, for the `src` of an `<img>`: dark on white, with the margin that a camera
 * needs. The text of a code that connects a wallet has a key in it: draw it, and keep it nowhere.
 */
export const qr = (code: Redacted.Redacted<string>): string => {
  const rows = rowsOf(Redacted.value(code)) ?? [];
  const dark = rows.flatMap((row, y) =>
    [...row.matchAll(/1+/g)].map(
      ({ 0: { length }, index }) => `M${index} ${y}h${length}v1h-${length}z`,
    ),
  );
  const size = rows.length + 2 * MARGIN;
  const white = `M-${MARGIN}-${MARGIN}h${size}v${size}h-${size}z`;
  return addressOf(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-${MARGIN} -${MARGIN} ${size} ${size}" shape-rendering="crispEdges"><path fill="#fff" d="${white}"/><path d="${dark.join("")}"/></svg>`,
  );
};
