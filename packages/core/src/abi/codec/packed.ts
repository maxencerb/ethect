/**
 * `abi.encodePacked`: each value in the bytes its type takes, one after the other, with no
 * padding, no offset and no length. The items of an array are the exception: each takes whole
 * words, as `abi.encode` writes them, and nothing says how many there are.
 *
 * ```text
 * uint16 1              0001
 * address, string       their bytes
 * uint16[] [1, 2]       0000…0001 0000…0002
 * ```
 *
 * Nothing in the bytes says where a value ends: `("a", "bc")` and `("ab", "c")` are packed alike.
 */
import { Result } from "effect";
import { AbiError } from "../../errors/AbiError.ts";
import * as Hex from "../../primitives/Hex.ts";
import type { Layout, Type, Value } from "../Type.ts";
import { encode } from "./encode.ts";
import { type Failed, plainOf } from "./parameters.ts";

/** Whether a type holds a tuple or a struct. */
const hasTuple = (layout: Layout): boolean =>
  layout.kind === "tuple" || (layout.kind === "array" && hasTuple(layout.item));

/**
 * Whether Solidity packs the values of a type: no struct, and no array of items of no fixed size.
 */
const isPacked = (layout: Layout): boolean =>
  !hasTuple(layout) && !(layout.kind === "array" && layout.item.dynamic);

/** The digits of one value. It is a plain value of the layout, already checked. */
const digitsOf = (layout: Layout, value: Value): string => {
  switch (layout.kind) {
    case "uint":
    case "int":
      return BigInt.asUintN(layout.bits, value as bigint)
        .toString(16)
        .padStart(layout.bits / 4, "0");
    case "bool":
      return value === true ? "01" : "00";
    case "string":
      return Hex.fromUtf8(value as string).slice(2);
    case "array": {
      const digits = Hex.fromBytes(encode([{ name: undefined, layout }], [value]));
      // the items alone: an array of any length has its offset and its length before them
      return digits.slice(layout.length === undefined ? 2 + 2 * 64 : 2);
    }
    default:
      return (value as string).slice(2);
  }
};

/** The packed encoding of values, one per type. */
export const encodePacked = (
  types: ReadonlyArray<Type<any, any>>,
  values: ReadonlyArray<unknown>,
): Result.Result<Hex.Hex, Failed> =>
  Result.flatMap(plainOf(types, values), ({ parts, plain }) => {
    const refused = parts.find(({ layout }) => !isPacked(layout));
    return refused === undefined
      ? Result.succeed(
          `0x${parts.map(({ layout }, index) => digitsOf(layout, plain[index]!)).join("")}` as const,
        )
      : Result.fail(
          new AbiError({
            message: `Solidity packs no ${refused.layout.signature}: no struct, and no array of strings, of bytes or of arrays of any length`,
          }),
        );
  });
