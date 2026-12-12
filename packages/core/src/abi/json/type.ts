/**
 * A parameter of a JSON ABI as a Solidity type. It never fails: what is no
 * type gives one whose every use fails, and says why.
 */
import { Predicate } from "effect";
import { written } from "../../contract/internal/text.ts";
import { refused } from "../types/make.ts";
import type { Type } from "../Type.ts";
import { array } from "../types/array.ts";
import { indexed } from "../types/indexed.ts";
import { type Fields, struct } from "../types/struct.ts";
import { tuple } from "../types/tuple.ts";
import { elementary } from "./elementary.ts";

/** `uint256[2][]`: a type, then the arrays written after it. The last one holds the others. */
const ARRAY = /^(.*)\[(|[1-9]\d*)\]$/s;

const REFERENCE = /^(string|bytes|tuple.*|.*\])$/s;

/**
 * Whether a type, as a JSON ABI writes it, is one Solidity keeps by reference:
 * `string`, `bytes`, an array and a tuple. A parameter of one says where it is
 * kept, and a topic holds its hash.
 */
export const isReference = (type: string): boolean => REFERENCE.test(type);

/** The name of a parameter. None for one that has no name, or an empty one. */
export const nameOf = (parameter: unknown): string | undefined =>
  Predicate.hasProperty(parameter, "name") &&
  typeof parameter.name === "string" &&
  parameter.name !== ""
    ? parameter.name
    : undefined;

/**
 * Types under the names of their parameters, when each has a name of its own.
 * None when one has no name, or the name of another: they are then told apart
 * by their place.
 */
export const byName = (
  parameters: ReadonlyArray<unknown>,
  types: ReadonlyArray<Type<any, any>>,
): Fields | undefined => {
  const names = parameters.map(nameOf);
  const named = names.length > 0 && !names.includes(undefined);
  return named && new Set(names).size === names.length
    ? Object.fromEntries(names.map((name, index) => [name, types[index]]))
    : undefined;
};

/**
 * How many arrays and tuples a type may hold inside one another. No contract
 * comes near it, and an ABI that goes past it is refused before it is read
 * all the way down: one made to nest without end cannot exhaust the stack.
 */
export const DEPTH = 32;

/** What a type that nests deeper is refused for. */
export const tooDeep = `A type nests ${DEPTH} arrays and tuples at most`;

/** The components of a tuple: a struct when each has a name, a tuple when one has none. */
const composite = (components: unknown, depth: number): Type<any, any> => {
  if (!Array.isArray(components)) {
    return refused(`A tuple has components: ${written(components)} is no list of them`);
  }
  const types = components.map((component) => nested(component, depth));
  const fields = byName(components, types);
  return fields === undefined ? tuple(types) : struct(fields);
};

/** The type a JSON ABI writes as `type`, with the components of the tuple in it. */
const named = (type: string, components: unknown, depth: number): Type<any, any> => {
  const list = ARRAY.exec(type);
  if (list !== null || type === "tuple") {
    if (depth === DEPTH) return refused(tooDeep);
    if (list === null) return composite(components, depth + 1);
    const [, item = "", length] = list;
    return array(named(item, components, depth + 1), length === "" ? undefined : Number(length));
  }
  return elementary(type) ?? refused(`${type} is not a Solidity type`);
};

/** What a parameter writes as its type, when it writes one. */
const writtenIn = (parameter: unknown): string | undefined =>
  Predicate.hasProperty(parameter, "type") && typeof parameter.type === "string"
    ? parameter.type
    : undefined;

/** The type of a parameter that is `depth` arrays and tuples inside another. */
const nested = (parameter: unknown, depth: number): Type<any, any> => {
  const type = writtenIn(parameter);
  if (type === undefined) return refused(`A parameter has a type: ${written(parameter)} has none`);
  const components = Predicate.hasProperty(parameter, "components")
    ? parameter.components
    : undefined;
  return named(type, components, depth);
};

/** The type of a parameter. */
export const typeOf = (parameter: unknown): Type<any, any> => nested(parameter, 0);

/**
 * The type of a field of an event. An indexed one is stored in a topic: as it
 * is, or as its hash for a type a topic cannot hold.
 */
export const topicOf = (parameter: unknown): Type<any, any> => {
  const type = typeOf(parameter);
  if (!Predicate.hasProperty(parameter, "indexed") || parameter.indexed !== true) return type;
  return isReference(writtenIn(parameter) ?? "") ? indexed(type, "hash") : indexed(type);
};
