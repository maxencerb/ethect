import { Schema } from "effect";
import { layoutOf, ofParts, refused } from "../codec/layout.ts";
import { type Reference, reference, type Type } from "../Type.ts";

/** `T[]`, or `T[length]`. */
export const array = <T>(item: Type<T>, length?: number): Reference<ReadonlyArray<T>> => {
  const layout = layoutOf(item);
  if (layout.kind === "invalid") return reference(refused(layout.reason));
  const items = ofParts(Schema.Array(item), length);
  // a length that is none is said by the layout, at the first use
  return reference(
    length !== undefined && Number.isInteger(length) && length > 0
      ? items.check(Schema.isBetweenLength(length, length))
      : items,
  );
};
