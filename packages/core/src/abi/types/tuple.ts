import { Schema } from "effect";
import type { Values } from "../../internal/abi.ts";
import { componentsOf, ofParts, reasonAmong, refused } from "../codec/layout.ts";
import { type Reference, reference, type Type } from "../Type.ts";

/** Unnamed components, as a readonly tuple. */
export const tuple = <const Items extends ReadonlyArray<Type<any>>>(
  items: Items,
): Reference<Values<Items>> => {
  // a schema of what is no Solidity type is not built: `Schema.Tuple` throws on some
  const reason = reasonAmong(componentsOf(items));
  return reference(
    reason === undefined ? (ofParts(Schema.Tuple(items)) as never) : refused(reason),
  );
};
