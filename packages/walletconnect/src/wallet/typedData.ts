/**
 * Typed data as it is signed: the fields its types declare, and nothing else.
 *
 * An app may put more in the message than the types name, or a domain that `EIP712Domain` does not
 * declare. None of that is in the signature. Shown to a person, it would be read as what they sign:
 * `{ "to": "0x…", "note": "only a test" }`. So it is taken out before anybody sees it.
 *
 * All of this runs before a person is asked, on what a stranger wrote: its time goes with the length
 * of the message, whatever is in it.
 */
import type * as Signer from "@ethect/core/Signer";
import * as Read from "../protocol/read.ts";

type TypedData = Signer.TypedData;
type Fields = TypedData["types"][string];

/** A struct: the fields it declares, in their order, and the place and the type of each. */
interface Struct {
  readonly fields: Fields;
  readonly places: ReadonlyMap<string, { readonly place: number; readonly type: string }>;
}
type Structs = ReadonlyMap<string, Struct>;

const DOMAIN = "EIP712Domain";
/** The fields a domain has when its type is not declared (EIP-712). */
const STANDARD = ["name", "version", "chainId", "verifyingContract", "salt"];
/** The longest name of a field or a type that is read: nobody writes one. */
const LONGEST = 256;
/** How deep a value may be nested, as for whoever signs it. */
const DEEPEST = 64;

/** What a type names, without its lists: `Person` for `Person[2][]`. */
const nameOf = (type: string): string => type.split("[", 1)[0]!;

/** What a list is a list of, or `undefined` for a type that is none: `Person[2]` for `Person[2][]`. */
const itemOf = (type: string): string | undefined =>
  type.endsWith("]") ? type.slice(0, type.lastIndexOf("[")) : undefined;

const isName = (name: string) => name !== "" && name.length <= LONGEST;

/** Whether a name is one a type can have: no part of it is a list. */
const isNamed = (name: string) => isName(name) && !name.includes("[") && !name.includes("]");

/** Whether a type is a name, and after it nothing but lists. */
const isType = (type: string): boolean => {
  if (!isName(type) || !isNamed(nameOf(type))) return false;
  const lists = type.slice(nameOf(type).length).split("]");
  return lists.pop() === "" && lists.every((list) => /^\[\d*$/.test(list));
};

/** The structs that are declared, by name. A name such as `constructor` is one only when it is there. */
const structsIn = (types: unknown): Structs | undefined => {
  const structs = new Map<string, Struct>();
  for (const [name, declared] of Object.entries(Read.fields(types))) {
    if (!isNamed(name) || !Array.isArray(declared)) return undefined;
    const fields = declared.map((field) => {
      const { name, type } = Read.fields(field);
      return { name: Read.text(name), type: Read.text(type) };
    });
    if (!fields.every(({ name, type }) => isName(name) && isType(type))) return undefined;
    const places = new Map(fields.map(({ name, type }, place) => [name, { place, type }]));
    // of two fields of one name, both are signed, and one is seen
    if (places.size < fields.length) return undefined;
    structs.set(name, { fields, places });
  }
  return structs;
};

/** Whether a value holds values, one in the other, more often than `left` times. */
const isDeeper = (value: unknown, left: number): boolean =>
  typeof value === "object" &&
  value !== null &&
  (left === 0 || Object.values(value).some((item) => isDeeper(item, left - 1)));

/** What a value of a type is signed as. A value of another shape stays: the signer refuses it. */
const signed = (structs: Structs, type: string, value: unknown): unknown => {
  const item = itemOf(type);
  if (item !== undefined) {
    return Array.isArray(value) ? value.map((one) => signed(structs, item, one)) : value;
  }
  const struct = structs.get(type);
  if (struct === undefined || typeof value !== "object" || value === null) return value;
  // By what the value has, and not by what the type declares: a list may hold many empty ones.
  return Object.fromEntries(
    Object.entries(value)
      .flatMap(([name, one]) => {
        const known = struct.places.get(name);
        return known === undefined ? [] : [{ ...known, name, one }];
      })
      .sort((one, other) => one.place - other.place)
      .map(({ name, one, type }) => [name, signed(structs, type, one)]),
  );
};

/** The structs a struct is made of, itself included. */
const used = (structs: Structs, roots: ReadonlyArray<string>): ReadonlySet<string> => {
  const found = new Set<string>();
  const left = [...roots];
  for (let type = left.pop(); type !== undefined; type = left.pop()) {
    const name = nameOf(type);
    if (found.has(name) || !structs.has(name)) continue;
    found.add(name);
    for (const field of structs.get(name)!.fields) left.push(field.type);
  }
  return found;
};

/** The typed data of a request, or why it is none. */
export const read = (value: unknown): TypedData | string => {
  const { domain: given, message, primaryType, types } = Read.fields(value);
  const structs = structsIn(types);
  if (structs === undefined) return "its types are no lists of fields, each with a name and a type";
  const primary = Read.text(primaryType);
  if (!structs.has(primary)) {
    return `its primary type "${Read.short(primary)}" is not declared`;
  }
  if (isDeeper(given, DEEPEST) || isDeeper(message, DEEPEST)) return "it is nested too deep";
  const domain = Read.fields(given);
  const declared = structs.has(DOMAIN);
  const stray = Object.keys(domain).find((name) => !STANDARD.includes(name));
  if (!declared && stray !== undefined) {
    return `its domain has "${Read.short(stray)}", which no type declares`;
  }
  const kept = used(structs, [primary, DOMAIN]);
  return {
    domain: declared ? Read.fields(signed(structs, DOMAIN, domain)) : domain,
    types: Object.fromEntries(
      [...structs].flatMap(([name, { fields }]) => (kept.has(name) ? [[name, fields]] : [])),
    ),
    primaryType: primary,
    // typed data whose primary type is the domain is the domain alone
    message: primary === DOMAIN ? {} : Read.fields(signed(structs, primary, message)),
  };
};
