import type { ErrorOf, Values } from "../../internal/abi.ts";
import type { Value } from "../Abi.ts";
import { componentsOf, tupleLayout } from "../codec/layout.ts";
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

/** Unnamed components, as a readonly tuple. */
export const tuple = <const Items extends ReadonlyArray<Type<any, any>>>(
  items: Items,
): Reference<Values<Items>, ErrorOf<Items>> => {
  const layout = tupleLayout(componentsOf(items), "tuple");
  if (layout.kind === "invalid") return reference(refused(layout.reason));
  const parts = items.map((item) => codecOf<unknown, unknown>(item));
  const changing = parts.flatMap((part, index) => (part.same ? [] : [index]));
  return reference<any, any>(
    make<any, any>({
      layout,
      toPlain: (value) => {
        if (!Array.isArray(value)) return new Refusal("Expected array");
        // in the order its Schema checks it: each item, then what is past the last
        const plain: Array<Value> = [];
        for (let index = 0; index < parts.length; index++) {
          if (index >= value.length) return within(new Refusal("Missing key"), index);
          const part = parts[index]!.toPlain(value[index]);
          if (isStop(part)) return within(part, index);
          plain.push(part);
        }
        return value.length > parts.length
          ? within(new Refusal("Expected no excess property"), parts.length)
          : plain;
      },
      fromPlain: (plain) => {
        const values = plain as Array<unknown>;
        for (const index of changing) {
          const value = parts[index]!.fromPlain(values[index] as Value);
          if (isStop(value)) return within(value, index);
          values[index] = value;
        }
        return values;
      },
      same: changing.length === 0,
      source: { kind: "tuple", items },
    }),
  );
};
