import type { ErrorOf, Solidity, TypeOf } from "../../internal/abi.ts";
import type { Fields, Value } from "../Abi.ts";
import { structLayout } from "../codec/layout.ts";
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

// Declared in the file of its module, `Abi`.
export type { Fields } from "../Abi.ts";

/**
 * The struct of `fields`. Its layout is that of its fields, read here, once,
 * in the order they are written. Fields that are not those of a struct still
 * give one: every use of it fails, and says why.
 */
export const fieldsOf = (fields: Fields): Type<{ readonly [name: string]: unknown }, unknown> => {
  const layout = structLayout(fields);
  if (layout.kind === "invalid") return refused(layout.reason);
  // the layout has checked that they are identifiers: none is `__proto__`
  const names = Object.keys(fields);
  const parts = names.map((name) => codecOf<unknown, unknown>(fields[name]!));
  // A field named as a member of every object, `toString`, is one only when it is the value's own.
  const own = names.map((name) => Object.hasOwn(Object.prototype, name));
  const changing = parts.flatMap((part, index) => (part.same ? [] : [index]));
  return make({
    layout,
    toPlain: (value) => {
      // an object, never a list: the fields are read by name
      if (typeof value !== "object" || value === null || Array.isArray(value))
        return new Refusal("Expected object");
      const plain: { [name: string]: Value } = {};
      for (let index = 0; index < names.length; index++) {
        const name = names[index]!;
        const field = (value as { readonly [name: string]: unknown })[name];
        if (own[index] ? !Object.hasOwn(value, name) : field === undefined && !(name in value)) {
          return within(new Refusal("Missing key"), name);
        }
        const part = parts[index]!.toPlain(field);
        if (isStop(part)) return within(part, name);
        plain[name] = part;
      }
      return plain;
    },
    fromPlain: (plain) => {
      const fields = plain as { [name: string]: unknown };
      for (const index of changing) {
        const name = names[index]!;
        const value = parts[index]!.fromPlain(fields[name] as Value);
        if (isStop(value)) return within(value, name);
        fields[name] = value;
      }
      return fields;
    },
    same: changing.length === 0,
    source: { kind: "struct", fields },
  });
};

/** Named components, as a readonly object. The order of the fields is the order they are written in. */
export const struct = <const F extends Fields>(
  fields: F & Solidity<F>,
): Reference<TypeOf<F>, ErrorOf<F>> => reference(fieldsOf(fields) as never);
