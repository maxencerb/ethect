/** `uintN` and `intN`: a `bigint` in ABI bytes, and a `number` in code when it always fits one. */
import { Order, Schema, SchemaGetter } from "effect";
import { direct, REFUSED, SAME } from "../codec/direct.ts";
import { laidOut, word } from "../codec/layout.ts";
import type { Layout, Type } from "../Type.ts";

/** The widest integer a `number` holds exactly, with room to spare: `uint48` is a timestamp. */
type Narrow = 8 | 16 | 24 | 32 | 40 | 48;

const nameOf = (signed: boolean, bits: number) => `${signed ? "int" : "uint"}${bits}`;

const layoutOf = (signed: boolean, bits: number): Layout => ({
  ...word(signed ? "int" : "uint", nameOf(signed, bits)),
  bits,
});

/** The smallest and the largest value of the type. */
const bounds = (signed: boolean, bits: number): readonly [bigint, bigint] =>
  signed ? [-(2n ** BigInt(bits - 1)), 2n ** BigInt(bits - 1) - 1n] : [0n, 2n ** BigInt(bits) - 1n];

/** A value within the bounds of `name`. One that is not is named in the failure. */
const fits = <N extends bigint | number>(
  name: string,
  order: Order.Order<N>,
  minimum: N,
  maximum: N,
) =>
  Schema.makeFilter<N>(
    (value) => (value >= minimum && value <= maximum) || `${value} does not fit in ${name}`,
    { expected: name, arbitraryConstraint: { order, minimum, maximum } },
  );

/** An integer as the ABI stores it: a `bigint`, of any size. */
const stored = (signed: boolean, bits: number) =>
  laidOut(Schema.BigInt, layoutOf(signed, bits)).check(
    fits(nameOf(signed, bits), Order.BigInt, ...bounds(signed, bits)),
  );

/** An integer wider than 48 bits: a `bigint`. */
export const wide = (signed: boolean, bits: number): Type<bigint> => {
  const [minimum, maximum] = bounds(signed, bits);
  return direct(stored(signed, bits), {
    toPlain: (value) =>
      typeof value === "bigint" && value >= minimum && value <= maximum ? value : REFUSED,
    fromPlain: SAME,
  });
};

/** An integer of 48 bits or fewer: a `number`. */
export const narrow = (signed: boolean, bits: Narrow): Type<number> => {
  const [minimum, maximum] = bounds(signed, bits);
  const [low, high] = [Number(minimum), Number(maximum)];
  const type = stored(signed, bits).pipe(
    Schema.decodeTo(
      // an integer first: what is not one has no `bigint` to be written as
      Schema.Number.check(Schema.isInt(), fits(nameOf(signed, bits), Order.Number, low, high)),
      { decode: SchemaGetter.transform(Number), encode: SchemaGetter.transform(BigInt) },
    ),
  );
  // within 48 bits, an integer is a safe one: what `Schema.isInt` asks
  return direct(type, {
    toPlain: (value) =>
      typeof value === "number" && Number.isInteger(value) && value >= low && value <= high
        ? BigInt(value)
        : REFUSED,
    fromPlain: (plain) => Number(plain as bigint),
  });
};
