/**
 * RLP, Recursive Length Prefix: how Ethereum writes bytes, and lists of them. A block header, a
 * transaction and a node of a state proof are each a list written so. It has no numbers and no
 * names: what an item means is said elsewhere.
 */
import { Effect, Predicate, Result } from "effect";
import * as Bytes from "../crypto/bytes.ts";
import type { RlpError } from "../crypto/errors.ts";
import * as Raw from "../crypto/Rlp.ts";
import { quoted } from "../internal/quoted.ts";
import * as Hex from "./Hex.ts";

export { RlpError as Error } from "../crypto/errors.ts";

/** What RLP writes: bytes as hex, or a list of what it writes. */
export type Item = Hex.Hex | ReadonlyArray<Item>;

/** An item with its hex as bytes. `path` says where it is: `[1][0]`, and nothing for the whole. */
const bytesOf = (item: Item, path: string, depth: number): Result.Result<Raw.Item, RlpError> => {
  const where = path === "" ? "The item" : `The item at ${path}`;
  if (!Array.isArray(item)) {
    const bytes = Predicate.isString(item) ? Bytes.whole(item as Hex.Hex) : undefined;
    return bytes === undefined
      ? Raw.failed(
          "InvalidItem",
          `${where} is neither a list nor 0x-prefixed hex with two digits for each byte: ${quoted(item)}`,
        )
      : Result.succeed(bytes);
  }
  if (depth === Raw.DEEPEST)
    return Raw.failed("TooDeep", `${where} is a list ${depth + 1} deep, and ${depth} is the most`);
  const items: Array<Raw.Item> = [];
  // the first item that is refused ends it: a list that holds itself twice is never walked
  for (const [index, each] of (item as ReadonlyArray<Item>).entries()) {
    const read = bytesOf(each, `${path}[${index}]`, depth + 1);
    if (Result.isFailure(read)) return read;
    items.push(read.success);
  }
  return Result.succeed(items);
};

const hexOf = (item: Raw.Item): Item =>
  item instanceof Uint8Array ? Hex.fromBytes(item) : item.map(hexOf);

/** {@link encode} as a `Result`, for code that is not inside an `Effect`. */
export const encodeResult = (item: Item): Result.Result<Hex.Hex, RlpError> =>
  Result.map(bytesOf(item, "", 0), (bytes) => Hex.fromBytes(Raw.encode(bytes)));

/**
 * Writes bytes, or a list, as RLP. A number is its bytes with no zero in front, and zero is no
 * byte at all: ``Hex.trimStart(`0x${value.toString(16)}`)``.
 */
export const encode = (item: Item): Effect.Effect<Hex.Hex, RlpError> =>
  Effect.suspend(() => Effect.fromResult(encodeResult(item)));

/** {@link decode} as a `Result`, for code that is not inside an `Effect`. */
export const decodeResult = (rlp: Hex.Hex): Result.Result<Item, RlpError> => {
  const bytes = Bytes.whole(rlp);
  return bytes === undefined
    ? Raw.failed(
        "InvalidBytes",
        `Expected 0x-prefixed hex with two digits for each byte, got ${quoted(rlp)}`,
      )
    : Result.map(Raw.decode(bytes), hexOf);
};

/**
 * Reads the one item that is written. Each item has one writing, and any other is refused, as a
 * node refuses it.
 */
export const decode = (rlp: Hex.Hex): Effect.Effect<Item, RlpError> =>
  Effect.suspend(() => Effect.fromResult(decodeResult(rlp)));
