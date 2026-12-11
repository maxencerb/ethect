/**
 * Where a schema says it is a Solidity type, and how its values are laid out.
 *
 * An elementary type carries its layout. A schema of several values, an array,
 * a tuple or a struct, only says it is one of `Abi`'s: its layout is read from
 * the schemas it holds. So a layout is always that of the values its schema
 * encodes to, also for a schema that was rebuilt from another.
 */
import { Schema, SchemaAST } from "effect";
import type { Component, Layout, Type } from "../Type.ts";

/** The annotation a Solidity type is known by. */
const annotation = "@ethect/core/Abi/Layout";

/** What a schema is annotated with: the layout of an elementary type, or that its parts give it. */
export type Mark = Layout | { readonly kind: "parts"; readonly length?: number | undefined };

/** The mark of this AST itself, not of what a transformation of it encodes to. */
export const markOf = (ast: SchemaAST.AST): Mark | undefined =>
  ast.annotations?.[annotation] as Mark | undefined;

/** A schema as a Solidity type. */
export const laidOut = <S extends Schema.Top>(schema: S, mark: Mark): S["Rebuild"] =>
  // before any check: a check added later takes the annotations given after it
  schema.annotate({ [annotation]: mark });

/** A schema of several values as a Solidity type. An array says its length when it is fixed. */
export const ofParts = <S extends Schema.Top>(schema: S, length?: number): S["Rebuild"] =>
  laidOut(schema, { kind: "parts", length });

/** The layout of what is not a Solidity type: every use of it fails with `reason`. */
export const invalid = (reason: string): Layout => ({
  kind: "invalid",
  signature: "invalid",
  dynamic: false,
  headSize: 0,
  reason,
});

/** A type no value fits, for a definition that is not a Solidity type. */
export const refused = (reason: string): Type<never> =>
  laidOut(Schema.Never.annotate({ expected: reason }), invalid(reason));

/** The layout of a schema that was not built from the types of `Abi`. */
export const notAType = invalid("Not a Solidity type: a type is built from the types of Abi");
const optional = invalid("Not a Solidity type: a value of one is never absent");

/** One 32-byte word: every elementary type that is not `bytes` or `string`. */
export const word = <Kind extends Layout["kind"]>(kind: Kind, signature: string) =>
  ({ kind, signature, dynamic: false, headSize: 32 }) as const;

/** Why one of the components is not a Solidity type, when one is not. */
export const reasonAmong = (components: ReadonlyArray<Component>): string | undefined => {
  for (const { layout } of components) if (layout.kind === "invalid") return layout.reason;
  return undefined;
};

/** Values one after the other, each static one in place and each dynamic one by offset. */
const tuple = (components: ReadonlyArray<Component>, kind: "tuple" | "struct"): Layout => {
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
  };
};

/** `item[]`, or `item[length]`. */
const array = (item: Layout, length: number | undefined): Layout => {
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
  };
};

// `__proto__` is one in Solidity, but in an object it is not a field.
const IDENTIFIER = /^(?!__proto__$)[a-zA-Z_$][a-zA-Z0-9_$]*$/;

/** The fields of a struct, in the order its schema has them: the order they were written in. */
const struct = (fields: ReadonlyArray<SchemaAST.PropertySignature>): Layout => {
  // A key that reads as a number would come first, whatever the order it was written in.
  const stray = fields.find(({ name }) => typeof name !== "string" || !IDENTIFIER.test(name));
  if (stray !== undefined) {
    const written =
      typeof stray.name === "string" ? JSON.stringify(stray.name) : String(stray.name);
    return invalid(`A field is named by a Solidity identifier: ${written} is not one`);
  }
  const named = fields.map(({ name, type }) => ({ name: String(name), layout: read(type) }));
  return tuple(named, "struct");
};

// A transformation keeps the schema it starts from as the last link of its encoding.
const encodedEnd = (ast: SchemaAST.AST): SchemaAST.AST => {
  let end = ast;
  while (end.encoding !== undefined) end = end.encoding[end.encoding.length - 1]!.to;
  return end;
};

const find = (ast: SchemaAST.AST): Layout => {
  if (ast.context?.isOptional === true) return optional;
  const end = encodedEnd(ast);
  const mark = markOf(end);
  if (mark === undefined) return notAType;
  if (mark.kind !== "parts") return mark;
  if (SchemaAST.isObjects(end)) {
    return end.indexSignatures.length === 0 ? struct(end.propertySignatures) : notAType;
  }
  if (!SchemaAST.isArrays(end)) return notAType;
  const [item, ...others] = end.rest;
  if (item === undefined) {
    const unnamed = end.elements.map((element) => ({ name: undefined, layout: read(element) }));
    return tuple(unnamed, "tuple");
  }
  return others.length === 0 && end.elements.length === 0
    ? array(read(item), mark.length)
    : notAType;
};

/** The layout of each schema asked about, kept: a schema does not change. */
const layouts = new WeakMap<SchemaAST.AST, Layout>();

const read = (ast: SchemaAST.AST): Layout => {
  const known = layouts.get(ast);
  if (known !== undefined) return known;
  const layout = find(ast);
  layouts.set(ast, layout);
  return layout;
};

/**
 * The layout of a type: read from its annotation, at the encoded end of the
 * schema, so a type that went through a transformation still has one.
 */
export const layoutOf = (type: Type<any>): Layout =>
  Schema.isSchema(type) ? read(type.ast) : notAType;

/** The types as unnamed components: those of a tuple, and the arguments of a call. */
export const componentsOf = (types: ReadonlyArray<Type<any>>): ReadonlyArray<Component> =>
  types.map((type) => ({ name: undefined, layout: layoutOf(type) }));
