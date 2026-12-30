/** `uintN` and `intN`: a `bigint` in ABI bytes, and a `number` in code when it always fits one. */
import { word } from "../codec/layout.ts";
import { type Layout, Refusal, type Type } from "../Type.ts";
import { elementary } from "./make.ts";

/** The widest integer a `number` holds exactly, with room to spare: `uint48` is a timestamp. */
type Narrow = 8 | 16 | 24 | 32 | 40 | 48;

const nameOf = (signed: boolean, bits: number) => `${signed ? "int" : "uint"}${bits}`;

const layoutOf = (signed: boolean, bits: number): Layout => ({
  ...word(signed ? "int" : "uint", nameOf(signed, bits)),
  bits,
});

/** The smallest and the largest value of the type. */
export const bounds = (signed: boolean, bits: number): readonly [bigint, bigint] =>
  signed ? [-(2n ** BigInt(bits - 1)), 2n ** BigInt(bits - 1) - 1n] : [0n, 2n ** BigInt(bits) - 1n];

/** An integer wider than 48 bits: a `bigint`. */
export const wide = (signed: boolean, bits: number): Type<bigint> => {
  const [minimum, maximum] = bounds(signed, bits);
  const name = nameOf(signed, bits);
  return elementary(layoutOf(signed, bits), (value) =>
    typeof value !== "bigint"
      ? new Refusal("Expected bigint")
      : value >= minimum && value <= maximum
        ? value
        : new Refusal(`${value} does not fit in ${name}`, "OutOfRange"),
  );
};

/** An integer of 48 bits or fewer: a `number`. */
export const narrow = (signed: boolean, bits: Narrow): Type<number> => {
  const [minimum, maximum] = bounds(signed, bits);
  const [low, high] = [Number(minimum), Number(maximum)];
  const name = nameOf(signed, bits);
  // within 48 bits, an integer is a safe one
  return elementary(
    layoutOf(signed, bits),
    (value) =>
      typeof value !== "number"
        ? new Refusal("Expected number")
        : !Number.isInteger(value)
          ? new Refusal("Expected an integer")
          : value >= low && value <= high
            ? BigInt(value)
            : new Refusal(`${value} does not fit in ${name}`, "OutOfRange"),
    (plain) => Number(plain as bigint),
  );
};
