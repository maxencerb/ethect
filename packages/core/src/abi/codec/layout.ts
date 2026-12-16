/**
 * How values of a type are laid out: each type carries its layout, made when
 * the type is. A struct, a tuple and an array lay theirs out from the layouts
 * of their parts.
 */
import { codecOf, type Component, isType, type Layout, type Pick, type Type } from "../Type.ts";

/** The layout of what is not a Solidity type: every use of it fails with `reason`. */
export const invalid = (reason: string): Layout => ({
  kind: "invalid",
  signature: "invalid",
  dynamic: false,
  headSize: 0,
  reason,
});

/** Why a value that was not built from the types of `Abi` is no type. */
export const NOT_A_TYPE = "Not a Solidity type: a type is built from the types of Abi";

/** The layout of a value that was not built from the types of `Abi`. */
export const notAType = invalid(NOT_A_TYPE);

/** One 32-byte word: every elementary type that is not `bytes` or `string`. */
export const word = <Kind extends Layout["kind"]>(kind: Kind, signature: string) =>
  ({ kind, signature, dynamic: false, headSize: 32 }) as const;

/** Why one of the components is not a Solidity type, when one is not. */
export const reasonAmong = (components: ReadonlyArray<Component>): string | undefined => {
  for (const { layout } of components) if (layout.kind === "invalid") return layout.reason;
  return undefined;
};

/** Values one after the other, each static one in place and each dynamic one by offset. */
/** A layout that holds `Abi.oneOf` in place: it reads itself, and says why when it fails. */
const holding = (held: Pick | undefined) => held && { pick: held, held };

export const tupleLayout = (
  components: ReadonlyArray<Component>,
  kind: "tuple" | "struct",
): Layout => {
  const reason =
    components.length === 0
      ? `A ${kind} has one ${kind === "tuple" ? "component" : "field"} or more`
      : reasonAmong(components);
  if (reason !== undefined) return invalid(reason);
  const dynamic = components.some((component) => component.layout.dynamic);
  return {
    kind: "tuple",
    signature: `(${components.map((component) => component.layout.signature).join(",")})`,
    dynamic,
    headSize: dynamic ? 32 : components.reduce((size, { layout }) => size + layout.headSize, 0),
    components,
    // what `Abi.oneOf` says of being held, passed on to what holds this
    ...holding(components.find((component) => component.layout.held)?.layout.held),
  };
};

/** `item[]`, or `item[length]`. */
export const arrayLayout = (item: Layout, length: number | undefined): Layout => {
  if (item.kind === "invalid") return item;
  if (length !== undefined && !(Number.isInteger(length) && length > 0)) {
    return invalid(`An array of a fixed length has one item or more: ${length} is no length`);
  }
  const dynamic = length === undefined || item.dynamic;
  return {
    kind: "array",
    signature: `${item.signature}[${length ?? ""}]`,
    dynamic,
    headSize: dynamic ? 32 : item.headSize * length,
    item,
    length,
    // an array of a length not known is found by its offset, whatever it holds
    ...(length !== undefined && holding(item.held)),
  };
};

// `__proto__` is one in Solidity, but in an object it is not a field.
const IDENTIFIER = /^(?!__proto__$)[a-zA-Z_$][a-zA-Z0-9_$]*$/;

/** The fields of a struct, in the order they were written in. */
export const structLayout = (fields: { readonly [name: string]: unknown }): Layout => {
  // A key that reads as a number would come first, whatever the order it was written in.
  const names = Reflect.ownKeys(fields);
  const stray = names.find((name) => typeof name !== "string" || !IDENTIFIER.test(name));
  if (stray !== undefined) {
    const written = typeof stray === "string" ? JSON.stringify(stray) : String(stray);
    return invalid(`A field is named by a Solidity identifier: ${written} is not one`);
  }
  const named = (names as ReadonlyArray<string>).map((name) => ({
    name,
    layout: layoutOf(fields[name] as Type<any, any>),
  }));
  return tupleLayout(named, "struct");
};

/** The layout of a type, made when the type was. */
export const layoutOf = (type: Type<any, any>): Layout =>
  isType(type) ? codecOf(type).layout : notAType;

/** The types as unnamed components: those of a tuple, and the arguments of a call. */
export const componentsOf = (types: ReadonlyArray<Type<any, any>>): ReadonlyArray<Component> =>
  types.map((type) => ({ name: undefined, layout: layoutOf(type) }));
