/**
 * Typed data as it is signed: the fields its types declare, and nothing else.
 *
 * An app may put more in the message than the types name, or a domain that `EIP712Domain` does not
 * declare. None of that is in the signature. Shown to a person, it would be read as what they sign:
 * `{ "to": "0x…", "note": "only a test" }`. So it is taken out before anybody sees it.
 */
import type * as Signer from "@ethect/core/Signer";
import * as Read from "../protocol/read.ts";

type TypedData = Signer.TypedData;
type Fields = TypedData["types"][string];

const DOMAIN = "EIP712Domain";
const ARRAY = /^(.+)\[\d*\]$/;
const BRACKETS = /(\[\d*\])+$/;

/** The structs that are declared, by name. A name such as `constructor` is one only when it is there. */
const structsIn = (types: unknown): ReadonlyMap<string, Fields> | undefined => {
  const structs = new Map<string, Fields>();
  for (const [name, declared] of Object.entries(Read.fields(types))) {
    if (!Array.isArray(declared)) return undefined;
    const fields = declared.map((field) => {
      const { name, type } = Read.fields(field);
      return { name: Read.text(name), type: Read.text(type) };
    });
    if (fields.some(({ name, type }) => name === "" || type === "")) return undefined;
    structs.set(name, fields);
  }
  return structs;
};

/** What a value of a type is signed as. A value of another shape stays, for the signer to refuse. */
const signed = (structs: ReadonlyMap<string, Fields>, type: string, value: unknown): unknown => {
  const of = ARRAY.exec(type)?.[1];
  if (of !== undefined) {
    return Array.isArray(value) ? value.map((item) => signed(structs, of, item)) : value;
  }
  const fields = structs.get(type);
  if (fields === undefined || typeof value !== "object" || value === null) return value;
  const given = new Map(Object.entries(value));
  return Object.fromEntries(
    fields.flatMap(({ name, type }) =>
      given.has(name) ? [[name, signed(structs, type, given.get(name))]] : [],
    ),
  );
};

/** The structs a struct is made of, itself included. */
const used = (structs: ReadonlyMap<string, Fields>, roots: ReadonlyArray<string>) => {
  const found = new Set<string>();
  const left = [...roots];
  for (let type = left.pop(); type !== undefined; type = left.pop()) {
    const name = type.replace(BRACKETS, "");
    if (found.has(name) || !structs.has(name)) continue;
    found.add(name);
    left.push(...structs.get(name)!.map((field) => field.type));
  }
  return found;
};

/** The typed data of a request, or why it is none. */
export const read = (value: unknown): TypedData | string => {
  const { domain, message, primaryType, types } = Read.fields(value);
  const structs = structsIn(types);
  if (structs === undefined) return "its types are no lists of fields";
  const primary = Read.text(primaryType);
  if (!structs.has(primary)) return `its primary type "${primary}" is not declared`;
  const declared = structs.has(DOMAIN);
  const kept = used(structs, [primary, DOMAIN]);
  return {
    domain: Read.fields(declared ? signed(structs, DOMAIN, Read.fields(domain)) : domain),
    types: Object.fromEntries([...structs].filter(([name]) => kept.has(name))),
    primaryType: primary,
    // typed data whose primary type is the domain is the domain alone
    message: primary === DOMAIN ? {} : Read.fields(signed(structs, primary, message)),
  };
};
