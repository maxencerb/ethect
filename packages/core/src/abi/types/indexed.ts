import type * as Hex from "../../primitives/Hex.ts";
import { layoutOf } from "../codec/layout.ts";
import {
  codecOf,
  type Indexed,
  isType,
  type Layout,
  make,
  type Reference,
  type Type,
} from "../Type.ts";
import { bytes32 } from "./fixedBytes.ts";
import { refused } from "./make.ts";

/** The types a topic cannot hold: Solidity stores the hash of their value in it. */
const isHashed = ({ kind }: Layout): boolean =>
  kind === "string" || kind === "bytes" || kind === "array" || kind === "tuple";

/** A type that says itself that a topic holds its hash: one of `Abi`'s own, as `Abi` gives it. */
const isReference = (type: Type<any, any>): boolean =>
  "reference" in type && type.reference === true;

// the same codec as a type of its own: the type given is left as it is
const marked = <T, E>(type: Type<T, E>): Indexed<T, never> =>
  Object.assign(isType(type) ? make(codecOf(type)) : type, { indexed: true as const }) as never;

/**
 * Marks an event field as stored in a topic.
 *
 * ```text
 * Abi.indexed(Abi.address)        the topic holds the address: the field is the address
 * Abi.indexed(Abi.string)         the topic holds keccak256 of the text: the field is that hash
 * Abi.indexed(Label, "hash")      the same, for a type of your own built on a `string`
 * ```
 *
 * A `string`, `bytes`, an array, a tuple or a struct is only ever stored as
 * its hash. Those of `Abi` say so in their type (`Reference`), and the field
 * is typed as the hash it holds. A type mapped from one is a new type that no
 * longer says it: `"hash"` does. A type marked the wrong way is not a type:
 * every use of it fails, and says which way to mark it.
 */
export const indexed: {
  <T, E>(type: Reference<T, E>): Indexed<Hex.Hex>;
  <T, E>(type: Type<T, E>, stored: "hash"): Indexed<Hex.Hex>;
  <T, E>(type: Type<T, E>): Indexed<T, E>;
  // typed without what its type fails with: the overloads say it
} = (type: Type<any, any>, stored?: "hash"): Indexed<any, never> => {
  const layout = layoutOf(type);
  if (layout.kind === "invalid") return marked(type);
  const asHash = stored === "hash" || isReference(type);
  if (isHashed(layout)) {
    return asHash
      ? Object.assign(marked(bytes32), { hashed: type })
      : marked(
          refused(
            `${layout.signature} is stored in a topic as its hash: mark it with Abi.indexed(type, "hash")`,
          ),
        );
  }
  return stored === undefined
    ? marked(type)
    : marked(
        refused(
          `${layout.signature} is stored in a topic as it is: mark it with Abi.indexed(type)`,
        ),
      );
};
