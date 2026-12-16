/**
 * One value, several encodings: a type that decodes with the first of its types the bytes fit,
 * and encodes with the first. What a contract answers in more than one shape, as DSToken's
 * `symbol` (MKR, SAI) answers 32 bytes where most tokens answer a `string`.
 */
import { invalid, layoutOf } from "../codec/layout.ts";
import { codecOf, type Layout, make, type Type } from "../Type.ts";
import { uint256 } from "./integers.ts";

/** Whether a layout can be static: a static type, or `Abi.oneOf` with one among its own. */
const isStatic = (layout: Layout): boolean => !layout.dynamic || !!layout.among?.some(isStatic);

/** The word an offset is read from. */
const offset = /* @__PURE__ */ layoutOf(uint256);

/**
 * A type that decodes with the first of `types` whose layout the bytes fit, and encodes with
 * the first. Its Solidity type is the first's: the signature of a function says it.
 *
 * ```ts
 * // a string, else 32 bytes, as MKR answers `symbol`: "USDC", or 0x4d4b5200…
 * const symbol = Fn.view()("symbol", { inputs: [], output: Abi.oneOf(Abi.string, Abi.bytes32) })
 * ```
 *
 * The bytes fit a type when its layout reads them: a `string` is at least two words, an offset
 * and a length, so one word never decodes as one. What is refused when it is used:
 *
 * - Types that take different room among the values around them: `Abi.string` and
 *   `Abi.bytes32` take one word, `Abi.tuple([Abi.uint256, Abi.uint256])` two.
 * - A static type anywhere but last: every type but the last is dynamic. A static type reads
 *   the offset a dynamic answer starts with, and would hide the types after it:
 *   `Abi.oneOf(Abi.bytes32, Abi.string)` would give the offset of every string. An `Abi.oneOf`
 *   among the types counts as static when one of its own types is. Two static types are refused
 *   too, as `Abi.oneOf(Abi.bool, Abi.uint256)`.
 *
 * Its place is a lone value, a function's only output: the dynamic types first, at most one
 * static type, last. There a dynamic type stands only where its offset leads past its own head,
 * as an encoding's always does, so a lone word reads as the last, static type: a word of zeros
 * is `0n` of `Abi.oneOf(Abi.string, Abi.uint256)`, not `""`.
 *
 * What a program can still meet:
 *
 * - Two dynamic types of one layout, a length then what it counts (`Abi.string` and
 *   `Abi.bytes`, `Abi.array(Abi.uint8)` and `Abi.bytes`), are told apart by nothing but their
 *   own checks: the first that fits reads. `Abi.oneOf(Abi.string, Abi.bytes, Abi.bytes32)` reads
 *   every answer of `bytes` as a `string`, what is no UTF-8 as U+FFFD.
 * - As an item of an array or a field of a struct it is no safe place: the layout around it
 *   changes with the type the contract answered. In an array, a type can fit by reading the next
 *   items' words: `Abi.array(Abi.oneOf(Abi.array(Abi.uint8), Abi.bytes))` reads a `bytes[]` of
 *   32-byte items as arrays of 32 numbers. A struct, a tuple or an array of fixed length is laid
 *   out as with the first type, which is dynamic: the static shape fails there with the
 *   decoder's own failure, as an offset that leads outside the data, and a word of zeros reads
 *   as the static type where the holder's offset of 0 points at it.
 * - Beside other values, a later type's word can be read as the first type's offset, when it is
 *   a small number that points at a value of the first type: `[Abi.oneOf(Abi.string,
 *   Abi.uint256), Abi.string]` reads the answer `(64, "hello")` as `["hello", "hello"]`.
 * - As an input, a value is encoded as the first type, or refused.
 * - What a type refuses once it has read (`Abi.mapOrFail`) is that type's failure: the next is
 *   not tried.
 *
 * ```text
 * service   none
 * RPC       none
 * ```
 */
export const oneOf = <const Types extends readonly [Type<any, any>, ...Array<Type<any, any>>]>(
  ...types: Types
): Type<
  Types[number] extends Type<infer T, any> ? T : never,
  Types[number] extends Type<any, infer E> ? E : never
> => {
  const among = types.map(layoutOf);
  const first = among[0];
  const refused = among.find((layout) => layout.kind === "invalid");
  const layout: Layout =
    first === undefined
      ? invalid("Abi.oneOf takes one type or more")
      : (refused ??
        (!among.every((one) => one.headSize === first.headSize)
          ? invalid(
              `The types of Abi.oneOf take the same room: ${among.map((one) => one.signature).join(", ")} do not`,
            )
          : among.some((one, index) => index < among.length - 1 && isStatic(one))
            ? invalid(
                `Abi.oneOf tries its types in order, and only the last may be static: a static type reads the offset a dynamic answer starts with. Put the dynamic types first, in ${among.map((one) => one.signature).join(", ")}`,
              )
            : {
                ...first,
                among,
                // each in turn till one fits, the value given with the place of the type that
                // read it. What a try read stays spent: the decoder's bound holds. A dynamic try
                // stands only where its offset leads past its own head, as an encoding's always
                // does: a word of zeros is no empty string, it is the static type's
                pick: (reading, start, head, readAt) => {
                  for (let index = 0; ; index++) {
                    const value =
                      among[index]!.dynamic &&
                      start + Number(readAt(reading, start, head, offset)) < head + 32
                        ? (reading.failure = `The offset at byte ${head} leads into the heads`)
                        : readAt(reading, start, head, among[index]!);
                    if (reading.failure === undefined) return [index, value] as never;
                    if (index === among.length - 1) return "";
                    reading.failure = undefined;
                  }
                },
              }));
  return make({
    layout,
    // written as the first type writes it
    toPlain: (value) => codecOf(types[0]).toPlain(value),
    // the layout decoder gives the place of the type the bytes fit, and its plain value
    fromPlain: (plain) => {
      const [index, value] = plain as unknown as readonly [number, never];
      return codecOf(types[index]!).fromPlain(value);
    },
    same: false,
    source: { kind: "oneOf", types },
  }) as never;
};
