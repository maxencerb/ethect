/**
 * Values of `Abi`'s own types to plain ABI values and back, without their
 * schemas: what the schema of one of them does is a check, and a number made
 * a `bigint` and back.
 *
 * - Decoding: the layout decoder has checked every bit those schemas check
 *   (padding, sign, lowercase hex, lengths), so what it reads is the value.
 *   A `uint8`…`uint48` and an `int8`…`int48` become a `number`.
 * - Encoding: a value is checked here with the conditions of its schema. One
 *   this refuses goes through the schema, which decides, and words the failure.
 *
 * A struct, a tuple or an array of them is one too, as long as nothing was
 * added to it: a check, a transformation, a class. Any other schema, and a
 * type a program built on one of these, goes through its schema.
 */
import { Predicate, type Schema, SchemaAST } from "effect";
import type { Value } from "../Type.ts";
import { markOf } from "./layout.ts";

/** What `toPlain` gives for a value it does not take: the schema decides. */
export const REFUSED: unique symbol = Symbol("@ethect/core/Abi/Refused");

/** The `fromPlain` of a type whose plain value is its value. */
export const SAME = (plain: Value): unknown => plain;

/** A type's values to plain ABI values and back, without its schema. */
export interface Direct {
  /** The plain value of a value, checked as the schema checks it, or `REFUSED`. */
  readonly toPlain: (value: unknown) => Value | typeof REFUSED;
  /** The value of a plain value the layout decoder read. It may change it in place: it is new. */
  readonly fromPlain: (plain: Value) => unknown;
}

/** The elementary types of `Abi`, marked as they are made, and what was found of the others: `null` for none. */
const known = new WeakMap<SchemaAST.AST, Direct | null>();

/**
 * Marks one of `Abi`'s elementary types: `direct` takes its values. It is
 * the schema itself that is marked, so a type built on it is not.
 */
export const direct = <S extends Schema.Top>(schema: S, codec: Direct): S => {
  known.set(schema.ast, codec);
  return schema;
};

/** How a type's values go to plain values and back without its schema. None when only the schema knows. */
export const directOf = (ast: SchemaAST.AST): Direct | undefined => {
  const found = known.get(ast);
  if (found !== undefined) return found ?? undefined;
  const made = partsOf(ast);
  known.set(ast, made ?? null);
  return made;
};

/** The parts of a struct, a tuple or an array of `Abi`, with nothing added to it. */
const partsOf = (ast: SchemaAST.AST): Direct | undefined => {
  const mark = markOf(ast);
  if (mark?.kind !== "parts" || ast.encoding !== undefined || ast.context?.isOptional === true) {
    return undefined;
  }
  // an array of a fixed length has one check, its length, which both ways ask for
  if ((ast.checks?.length ?? 0) > (mark.length === undefined ? 0 : 1)) return undefined;
  if (SchemaAST.isObjects(ast)) {
    return ast.indexSignatures.length === 0 ? struct(ast.propertySignatures) : undefined;
  }
  if (!SchemaAST.isArrays(ast)) return undefined;
  const [item, ...others] = ast.rest;
  if (item === undefined) return tuple(ast.elements);
  return others.length === 0 && ast.elements.length === 0 ? array(item, mark.length) : undefined;
};

/** Each of the ASTs, or none when one of them is none. */
const all = (asts: ReadonlyArray<SchemaAST.AST>): ReadonlyArray<Direct> | undefined => {
  const parts: Array<Direct> = [];
  for (const ast of asts) {
    const part = directOf(ast);
    if (part === undefined) return undefined;
    parts.push(part);
  }
  return parts;
};

/** The `fromPlain` of the parts that change their value, by where they are: none changes it when there is none. */
const changing = <Key>(keys: ReadonlyArray<Key>, parts: ReadonlyArray<Direct>) => {
  const where: Array<Key> = [];
  const how: Array<Direct["fromPlain"]> = [];
  for (let index = 0; index < parts.length; index++) {
    if (parts[index]!.fromPlain === SAME) continue;
    where.push(keys[index]!);
    how.push(parts[index]!.fromPlain);
  }
  return { where, how };
};

const struct = (fields: ReadonlyArray<SchemaAST.PropertySignature>): Direct | undefined => {
  const parts = all(fields.map(({ type }) => type));
  if (parts === undefined) return undefined;
  // the layout of the struct has checked that they are identifiers: none is `__proto__`
  const names = fields.map(({ name }) => String(name));
  // A field named as a member of every object, `toString`, is one only when it is the value's own: as the schema reads it.
  const own = names.map((name) => Object.hasOwn(Object.prototype, name));
  const { where, how } = changing(names, parts);
  return {
    toPlain: (value) => {
      if (!Predicate.isObject(value)) return REFUSED;
      const plain: { [name: string]: Value } = {};
      for (let index = 0; index < names.length; index++) {
        const name = names[index]!;
        if (own[index] && !Object.hasOwn(value, name)) return REFUSED;
        const part = parts[index]!.toPlain((value as { readonly [name: string]: unknown })[name]);
        if (part === REFUSED) return REFUSED;
        plain[name] = part;
      }
      return plain;
    },
    fromPlain:
      where.length === 0
        ? SAME
        : (plain) => {
            const fields = plain as { [name: string]: unknown };
            for (let index = 0; index < where.length; index++) {
              fields[where[index]!] = how[index]!(fields[where[index]!] as Value);
            }
            return fields;
          },
  };
};

const tuple = (elements: ReadonlyArray<SchemaAST.AST>): Direct | undefined => {
  const parts = all(elements);
  if (parts === undefined) return undefined;
  const { where, how } = changing(
    parts.map((_, index) => index),
    parts,
  );
  return {
    toPlain: (value) => {
      if (!Array.isArray(value) || value.length !== parts.length) return REFUSED;
      const plain: Array<Value> = [];
      for (let index = 0; index < parts.length; index++) {
        const part = parts[index]!.toPlain(value[index]);
        if (part === REFUSED) return REFUSED;
        plain.push(part);
      }
      return plain;
    },
    fromPlain:
      where.length === 0
        ? SAME
        : (plain) => {
            const items = plain as Array<unknown>;
            for (let index = 0; index < where.length; index++) {
              items[where[index]!] = how[index]!(items[where[index]!] as Value);
            }
            return items;
          },
  };
};

const array = (item: SchemaAST.AST, length: number | undefined): Direct | undefined => {
  const part = directOf(item);
  if (part === undefined) return undefined;
  const { toPlain, fromPlain } = part;
  return {
    toPlain: (value) => {
      if (!Array.isArray(value) || (length !== undefined && value.length !== length)) {
        return REFUSED;
      }
      const plain: Array<Value> = [];
      for (let index = 0; index < value.length; index++) {
        const each = toPlain(value[index]);
        if (each === REFUSED) return REFUSED;
        plain.push(each);
      }
      return plain;
    },
    fromPlain:
      fromPlain === SAME
        ? SAME
        : (plain) => {
            const items = plain as Array<unknown>;
            for (let index = 0; index < items.length; index++) {
              items[index] = fromPlain(items[index] as Value);
            }
            return items;
          },
  };
};
