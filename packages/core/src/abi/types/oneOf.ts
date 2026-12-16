/**
 * One value, several encodings: a type that decodes with the first of its types the bytes fit,
 * and encodes with the first. What a contract answers in more than one shape, as DSToken's
 * `symbol` (MKR, SAI) answers 32 bytes where most tokens answer a `string`.
 */
import { invalid, layoutOf } from "../codec/layout.ts";
import { codecOf, type Layout, make, type Type } from "../Type.ts";

/**
 * A type that decodes with the first of `types` whose layout the bytes fit, and encodes with
 * the first. Its Solidity type is the first's: the signature of a function says it. Each type
 * takes the same room among the values around it, one word for most: `Abi.string` and
 * `Abi.bytes32` do, `Abi.tuple(Abi.uint256, Abi.uint256)` does not, and is refused.
 *
 * ```ts
 * // a string, else text in 32 bytes, as MKR answers `symbol`
 * const symbol = Fn.view()("symbol", { inputs: [], output: Abi.oneOf(Abi.string, text32) })
 * ```
 *
 * The bytes fit a type when its layout reads them: a `string` is at least two words, an offset
 * and a length, so one word never decodes as one. What a type of your own refuses once read
 * (`Abi.mapOrFail`) is that type's failure: the next is not tried.
 *
 * It is read in its place among the values of a call, an event or an error, and as each item of
 * an array. A struct or a tuple that holds it is laid out as with the first type: where its
 * types do not agree on being dynamic (a `string` and a `bytes32`), a struct of the second is
 * not read.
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
        (among.every((one) => one.headSize === first.headSize)
          ? {
              ...first,
              // each in turn till one fits: what was read of one that did not is forgotten, and
              // the value is given with the place of the type that read it
              pick: (reading, start, head, readAt) => {
                const { budget } = reading;
                for (let index = 0; ; index++) {
                  const value = readAt(reading, start, head, among[index]!);
                  if (reading.failure === undefined || index === among.length - 1) {
                    return [BigInt(index), value];
                  }
                  reading.failure = undefined;
                  reading.budget = budget;
                }
              },
            }
          : invalid(
              `The types of Abi.oneOf take the same room: ${among.map((one) => one.signature).join(", ")} do not`,
            )));
  return make({
    layout,
    // written as the first type writes it
    toPlain: (value) => codecOf(types[0]).toPlain(value),
    // the layout decoder gives the place of the type the bytes fit, and its plain value
    fromPlain: (plain) => {
      const [index, value] = plain as readonly [bigint, never];
      return codecOf(types[Number(index)]!).fromPlain(value);
    },
    same: false,
    source: { kind: "oneOf", types },
  }) as never;
};
