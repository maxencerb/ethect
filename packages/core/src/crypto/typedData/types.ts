/**
 * The struct types typed data declares: whether they can be hashed, and how
 * EIP-712 writes them.
 */
import { Predicate } from "effect";
import type { TypedData } from "../../signer/service.ts";
import { isElementary } from "./elementary.ts";

/** The structs of typed data, each as the list of its fields. */
export type Types = TypedData["types"];

/** A type that is an array: what it is an array of, and how many when that is fixed. */
export const ARRAY_REGEXP = /^(.+)\[(\d*)\]$/;

/**
 * The pairs of brackets of an array, from the first one: it is tried at one place, however long the
 * type is.
 */
const BRACKETS_REGEXP = /^(?:\[\d*\])+$/;
const NAME_REGEXP = /^[A-Za-z0-9_$:]+$/;
// What reads as a type of Solidity, sizes that do not exist included: others would read `uint7` as
// one.
const SOLIDITY_REGEXP = /^(address|bool|string|(u?int|bytes)\d*)$/;

/**
 * What the text of a type is made of. In the name of a field, it would end the field, or the
 * struct, and begin another one: the hash would be the one of a type nobody declared.
 */
const FORGES_REGEXP = /[(),]/;

/** The fields a domain can have, in the order of the standard. */
const domainFields = [
  { name: "name", type: "string" },
  { name: "version", type: "string" },
  { name: "chainId", type: "uint256" },
  { name: "verifyingContract", type: "address" },
  { name: "salt", type: "bytes32" },
];

/** What a type is once it is no array: `Person` for `Person[2][]`. */
const itemOf = (type: string): string => {
  const start = type.indexOf("[");
  return start > 0 && BRACKETS_REGEXP.test(type.slice(start)) ? type.slice(0, start) : type;
};

const isField = (u: unknown): u is Types[string][number] =>
  Predicate.isReadonlyObject(u) &&
  Predicate.isString(u.name) &&
  u.name !== "" &&
  Predicate.isString(u.type);

/**
 * `EIP712Domain` for a domain: the fields it has, in the order of the
 * standard. A field the standard does not define cannot be hashed, and is
 * returned as `stray`.
 */
export const domainType = (
  domain: TypedData["domain"],
): { readonly fields: Types[string]; readonly stray: string | undefined } => ({
  fields: domainFields.filter(({ name }) => domain[name] != null),
  stray: Object.keys(domain).find(
    (key) => domain[key] != null && !domainFields.some(({ name }) => name === key),
  ),
});

/**
 * What keeps the types from being hashed, if anything: a struct under the name
 * of a type of Solidity, a field whose name would read as another type, or one
 * whose type is neither declared nor one of Solidity's.
 */
export const problem = (types: Types): string | undefined => {
  for (const [name, fields] of Object.entries(types)) {
    if (!NAME_REGEXP.test(name) || SOLIDITY_REGEXP.test(name)) {
      return `The type ${name} cannot be declared: a struct is named by letters, digits, _, $ and :, and not as a type of Solidity is`;
    }
    if (!Array.isArray(fields)) return `The type ${name} is not a list of fields`;
    for (const field of fields) {
      if (!isField(field)) return `The type ${name} has a field with no name or no type`;
      if (FORGES_REGEXP.test(field.name)) {
        return `The type ${name} has a field named ${JSON.stringify(field.name)}: with a parenthesis or a comma, it would be signed as another type`;
      }
      const type = itemOf(field.type);
      if (!Object.hasOwn(types, type) && !isElementary(type)) {
        return `${name}.${field.name} is of type ${field.type}, which is neither declared nor a type of Solidity`;
      }
    }
  }
  return undefined;
};

/** The structs a struct uses, in alphabetical order: those of its fields, and theirs. */
const used = (types: Types, struct: string): ReadonlyArray<string> => {
  const found = new Set<string>();
  const pending = [struct];
  while (pending.length > 0) {
    const name = itemOf(pending.pop()!);
    if (found.has(name) || !Object.hasOwn(types, name)) continue;
    found.add(name);
    for (const field of types[name]!) pending.push(field.type);
  }
  found.delete(struct);
  return [...found].sort();
};

/**
 * A struct as the standard writes it, `Mail(Person from,Person to,string contents)`,
 * followed by the structs it uses.
 */
export const encodeType = (types: Types, struct: string): string =>
  [struct, ...used(types, struct)]
    .map(
      (name) => `${name}(${types[name]!.map((field) => `${field.type} ${field.name}`).join(",")})`,
    )
    .join("");
