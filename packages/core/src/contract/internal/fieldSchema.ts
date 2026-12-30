/**
 * A field of a custom error as it is written: by its Solidity type, with every address in it
 * in EIP-55, as every address the package writes is. Read back, an address is taken in any
 * case. `Abi.address` alone writes lowercase, and reads nothing else.
 */
import { Predicate, Schema, SchemaTransformation } from "effect";
import { layoutOf } from "../../abi/codec/layout.ts";
import { schema } from "../../abi/schema.ts";
import type { Layout, Type, Value } from "../../abi/Type.ts";
import * as Address from "../../primitives/Address.ts";

/** Whether a value of the layout holds an address, however deep. */
const holdsAddress = (layout: Layout): boolean =>
  layout.kind === "address" ||
  (layout.kind === "array" && holdsAddress(layout.item)) ||
  (layout.kind === "tuple" &&
    layout.components.some((component) => holdsAddress(component.layout)));

/** The value with each of its addresses rewritten. */
const recased =
  (address: (text: string) => string) =>
  (layout: Layout, value: unknown): unknown => {
    const walk = recased(address);
    switch (layout.kind) {
      case "address":
        return Predicate.isString(value) ? address(value) : value;
      case "array":
        return Array.isArray(value) ? value.map((item) => walk(layout.item, item)) : value;
      case "tuple":
        if (Array.isArray(value)) {
          return value.map((item, index) => {
            const component = layout.components[index];
            return component === undefined ? item : walk(component.layout, item);
          });
        }
        if (!Predicate.isObject(value)) return value;
        return Object.fromEntries(
          Object.entries(value).map(([name, item]) => {
            const component = layout.components.find((each) => each.name === name);
            return [name, component === undefined ? item : walk(component.layout, item)];
          }),
        );
      default:
        return value;
    }
  };

/** The plain value of a layout, as JSON data holds it: an address in any case, no other check. */
const plain = (layout: Layout): Schema.Top => {
  switch (layout.kind) {
    case "bool":
      return Schema.Boolean;
    case "uint":
    case "int":
      return Schema.BigInt;
    case "array":
      return Schema.Array(plain(layout.item));
    case "tuple":
      return layout.components.every((component) => component.name !== undefined)
        ? Schema.Struct(
            Object.fromEntries(
              layout.components.map((component) => [component.name!, plain(component.layout)]),
            ),
          )
        : Schema.Tuple(layout.components.map((component) => plain(component.layout)));
    default:
      // an address, bytes, `bytesN`, a string: text
      return Schema.String;
  }
};

const lower = recased((text) => text.toLowerCase());
const checksummed = recased((text) => Address.checksum(text as Address.Address));

/**
 * The field of a custom error for a Solidity type: the type itself, or, for a type that holds
 * an address, the type with its addresses written in EIP-55 and read in any case.
 */
export const fieldSchema = (type: Type<any, any>): Schema.Top => {
  const layout = layoutOf(type);
  if (!holdsAddress(layout)) return schema(type);
  return plain(layout).pipe(
    Schema.decodeTo(
      schema(type),
      SchemaTransformation.transform<Value, unknown>({
        decode: (value) => lower(layout, value) as Value,
        encode: (value) => checksummed(layout, value),
      }),
    ),
  );
};
