/**
 * One value, several encodings: a type that decodes with the first of its types the bytes fit,
 * and encodes with the first. What a contract answers in more than one shape, as DSToken's
 * `symbol` (MKR, SAI) answers 32 bytes where most tokens answer a `string`.
 */
import { invalid, layoutOf } from "../codec/layout.ts";
import { codecOf, type Layout, make, type Type } from "../Type.ts";

/**
 * Whether the decoder can refuse a word of this layout: what fits every word of its room
 * (`uint256`, `int256`, `bytes32`, and a struct, a tuple or a fixed array made only of them)
 * cannot. A dynamic type can, by its offset. What a type of the program's own refuses after
 * reading (`Abi.mapOrFail`) does not count: the decoder has read it by then.
 */
const canRefuse = (layout: Layout): boolean =>
  layout.dynamic ||
  (layout.among === undefined
    ? layout.kind === "uint" || layout.kind === "int"
      ? layout.bits < 256
      : layout.kind === "fixedBytes"
        ? layout.size < 32
        : layout.kind === "array"
          ? layout.length !== 0 && canRefuse(layout.item)
          : layout.kind === "tuple"
            ? layout.components.some((one) => canRefuse(one.layout))
            : true
    : canRefuse(layout.among.at(-1)!));

/**
 * Whether one word of this layout reads the word 32, the offset a dynamic value starts with:
 * an integer or an address does, a `bool` or bytes shorter than 32 do not.
 */
const holds32 = (layout: Layout): boolean =>
  layout.among === undefined
    ? layout.kind === "fixedBytes"
      ? layout.size === 32
      : layout.kind === "tuple"
        ? layout.components.length === 1 && holds32(layout.components[0]!.layout)
        : layout.kind === "array"
          ? layout.length === 1 && holds32(layout.item)
          : layout.kind !== "bool"
    : layout.among.some(holds32);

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
 * and a length, so one word never decodes as one. What is refused when it is made:
 *
 * - Types that take different room among the values around them: `Abi.string` and
 *   `Abi.bytes32` take one word, `Abi.tuple([Abi.uint256, Abi.uint256])` two.
 * - A type that hides the types after it: one that fits every word of its room (`uint256`,
 *   `int256`, `bytes32`, and a tuple or a fixed array made only of them), or one word that takes
 *   the number 32 (an integer, an address) before a dynamic type, whose answer starts with that
 *   offset. `Abi.oneOf(Abi.bytes32, Abi.string)` would give the offset of every string. Put first
 *   the type that can refuse.
 *
 * What a program can still meet:
 *
 * - Beside other values, a later type's word can be read as the first type's offset, when it is
 *   a small number that points at a value of the first type: `[Abi.oneOf(Abi.string,
 *   Abi.uint256), Abi.string]` reads the answer `(64, "hello")` as `["hello", "hello"]`. Safe as
 *   a lone value, or when the later type's word cannot be a small number, as text in 32 bytes.
 * - Inside a struct, a tuple or an array of fixed length, it is laid out as its first type: where
 *   its types do not agree on being dynamic (a `string` and a `bytes32`), the second shape fails,
 *   and the failure says so. It is read in its place among the values of a call, an event or an
 *   error, and as each item of an array with no length, `Abi.array(type)`.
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
  // a type that fits every word of its room hides every type after it, and a word that holds
  // the number 32 hides the dynamic types after it: their answer starts with that offset
  const hidden = (one: Layout, index: number) =>
    among.findIndex(
      (after, later) =>
        later > index && (!canRefuse(one) || (after.dynamic && !one.dynamic && holds32(one))),
    );
  const hiding = among.findIndex((one, index) => hidden(one, index) !== -1);
  // laid out as the first, a struct or a fixed array holds the others where they do not fit
  const mixed = among.some((one) => one.dynamic !== first?.dynamic);
  const why = `. Held in a struct, a tuple or an array of fixed length, Abi.oneOf is laid out as ${first?.signature}: ${among
    .filter((one) => one.dynamic !== first?.dynamic)
    .map((one) => one.signature)
    .join(", ")} is not read there`;
  const layout: Layout =
    first === undefined
      ? invalid("Abi.oneOf takes one type or more")
      : (refused ??
        (!among.every((one) => one.headSize === first.headSize)
          ? invalid(
              `The types of Abi.oneOf take the same room: ${among.map((one) => one.signature).join(", ")} do not`,
            )
          : hiding !== -1
            ? invalid(
                `Abi.oneOf tries its types in order, and ${among[hiding]!.signature} fits what ${among[hidden(among[hiding]!, hiding)]!.signature} answers: the second is never tried. Put first the type that can refuse`,
              )
            : {
                ...first,
                among,
                // each in turn till one fits, the value given with the place of the type that
                // read it. What a try read stays spent: the decoder's bound holds
                pick: (reading, start, head, readAt) => {
                  for (let index = 0; ; index++) {
                    const value = readAt(reading, start, head, among[index]!);
                    if (reading.failure === undefined) return [index, value] as never;
                    if (index === among.length - 1) return "";
                    reading.failure = undefined;
                  }
                },
                // the holder is read as with the first type; where that fails, it says why
                ...(mixed && {
                  held: (reading, start, head, readAt, holder) => {
                    const value = readAt(reading, start, head, { ...holder, pick: undefined });
                    if (reading.failure !== undefined && !reading.failure.endsWith(why)) {
                      reading.failure += why;
                    }
                    return value;
                  },
                }),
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
