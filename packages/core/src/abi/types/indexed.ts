import type * as Hex from "../../primitives/Hex.ts";
import { layoutOf, refused } from "../codec/layout.ts";
import type { Indexed, Layout, Type } from "../Type.ts";
import { bytes32 } from "./fixedBytes.ts";

/** The types a topic cannot hold: Solidity stores the hash of their value in it. */
const isHashed = ({ kind }: Layout): boolean =>
  kind === "string" || kind === "bytes" || kind === "array" || kind === "tuple";

// the same schema as an object of its own: the type given is left as it is
const marked = <T>(type: Type<T>): Indexed<T> =>
  Object.assign(type.rebuild(type.ast) as Type<T>, { indexed: true as const });

/**
 * Marks an event field as stored in a topic.
 *
 * ```text
 * Abi.indexed(Abi.address)          the topic holds the address: the field is the address
 * Abi.indexed(Abi.string, "hash")   the topic holds keccak256 of the text: the field is that hash
 * ```
 *
 * A `string`, `bytes`, an array, a tuple or a struct is only ever stored as
 * its hash. Nothing in the TypeScript type of a Solidity type says which kind
 * it is, so `"hash"` says it: the field is then typed as the hash it holds. A
 * type marked the wrong way is not a type: every use of it fails, and says
 * which way to mark it.
 */
export const indexed: {
  <T>(type: Type<T>): Indexed<T>;
  <T>(type: Type<T>, stored: "hash"): Indexed<Hex.Hex>;
} = (type: Type<any>, stored?: "hash"): Indexed<any> => {
  const layout = layoutOf(type);
  if (layout.kind === "invalid") return marked(type);
  if (stored === undefined) {
    return isHashed(layout)
      ? marked(
          refused(
            `${layout.signature} is stored in a topic as its hash: mark it with Abi.indexed(type, "hash")`,
          ),
        )
      : marked(type);
  }
  return isHashed(layout)
    ? Object.assign(marked(bytes32), { hashed: type })
    : marked(
        refused(
          `${layout.signature} is stored in a topic as it is: mark it with Abi.indexed(type)`,
        ),
      );
};
