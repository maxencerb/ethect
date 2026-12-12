import type { Value } from "../Abi.ts";
import { arrayLayout, layoutOf } from "../codec/layout.ts";
import {
  codecOf,
  isStop,
  make,
  type Reference,
  Refusal,
  reference,
  type Type,
  within,
} from "../Type.ts";
import { refused } from "./make.ts";

/** `T[]`, or `T[length]`. */
export const array = <T, E = never>(
  item: Type<T, E>,
  length?: number,
): Reference<ReadonlyArray<T>, E> => {
  const layout = arrayLayout(layoutOf(item), length);
  if (layout.kind === "invalid") return reference(refused(layout.reason));
  const { toPlain, fromPlain, same } = codecOf(item);
  const expected = `Expected a value with a length of ${length}`;
  return reference(
    make<ReadonlyArray<T>, E>({
      layout,
      toPlain: (value) => {
        if (!Array.isArray(value)) return new Refusal("Expected array");
        const plain: Array<Value> = [];
        for (let index = 0; index < value.length; index++) {
          const each = toPlain(value[index]);
          if (isStop(each)) return within(each, index);
          plain.push(each);
        }
        // after its items, as its Schema checks it: what refuses the value is said the same way
        return length !== undefined && value.length !== length ? new Refusal(expected) : plain;
      },
      fromPlain: same
        ? (plain) => plain as ReadonlyArray<T>
        : (plain) => {
            const items = plain as Array<unknown>;
            for (let index = 0; index < items.length; index++) {
              const value = fromPlain(items[index] as Value);
              if (isStop(value)) return within(value, index);
              items[index] = value;
            }
            return items as ReadonlyArray<T>;
          },
      same,
      source: { kind: "array", item, length },
    }),
  );
};
