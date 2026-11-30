import { Schema } from "effect";
import { layoutOf, ofParts, refused } from "../codec/layout.ts";
import type { Type } from "../Type.ts";

/** `T[]`, or `T[length]`. */
export const array = <T>(item: Type<T>, length?: number): Type<ReadonlyArray<T>> => {
  const layout = layoutOf(item);
  if (layout.kind === "invalid") return refused(layout.reason);
  const items = ofParts(Schema.Array(item), length);
  // a length that is none is said by the layout, at the first use
  return length !== undefined && Number.isInteger(length) && length > 0
    ? items.check(Schema.isBetweenLength(length, length))
    : items;
};
