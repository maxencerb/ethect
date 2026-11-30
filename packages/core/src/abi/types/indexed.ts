import type * as Hex from "../../primitives/Hex.ts";
import { layoutOf, refused } from "../codec/layout.ts";
import type { Indexed, Layout, Reference, Type } from "../Type.ts";
import { bytes32 } from "./fixedBytes.ts";

/** The types a topic cannot hold: Solidity stores the hash of their value in it. */
const isHashed = ({ kind }: Layout): boolean =>
  kind === "string" || kind === "bytes" || kind === "array" || kind === "tuple";

/** A type that says itself that a topic holds its hash: one of `Abi`'s own, as `Abi` gives it. */
const isReference = (type: Type<any>): boolean => "reference" in type && type.reference === true;

// the same schema as an object of its own: the type given is left as it is
const marked = <T>(type: Type<T>): Indexed<T> =>
  Object.assign(type.rebuild(type.ast) as Type<T>, { indexed: true as const });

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
 * is typed as the hash it holds. A transformation of one is a new type that no
 * longer says it: `"hash"` does. A type marked the wrong way is not a type:
 * every use of it fails, and says which way to mark it.
 */
export const indexed: {
  <T>(type: Reference<T>): Indexed<Hex.Hex>;
  <T>(type: Type<T>, stored: "hash"): Indexed<Hex.Hex>;
  <T>(type: Type<T>): Indexed<T>;
} = (type: Type<any>, stored?: "hash"): Indexed<any> => {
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
