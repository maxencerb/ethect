/** Fields by name: those of an error, of an event, and the several values a function returns. */
import { Result } from "effect";
import { decodeParameters, type Failed } from "../../abi/codec/parameters.ts";
import { layoutOf, type Type } from "../../abi/Type.ts";
import { string } from "../../abi/types/elementary.ts";
import { type Fields as Written, struct } from "../../abi/types/struct.ts";
import { AbiError } from "../../errors/AbiError.ts";

/** The names of fields and their types, in the order they are written in. */
export interface Fields {
  readonly names: ReadonlyArray<string>;
  readonly types: ReadonlyArray<Type<any, any>>;
  /** Why they are not the fields of a definition, when they are not: every use of it fails with this. */
  readonly refused: AbiError | undefined;
}

/**
 * The fields of a definition. What a struct is refused for refuses them too: a
 * name that is no Solidity identifier, a type that is none. A definition may
 * have no field, where a struct has one or more.
 */
export const fieldsOf = (fields: Written): Fields => {
  const names = Object.keys(fields);
  const layout = names.length === 0 ? undefined : layoutOf(struct(fields));
  return {
    names,
    types: names.map((name) => fields[name]!),
    refused: layout?.kind === "invalid" ? new AbiError({ message: layout.reason }) : undefined,
  };
};

/**
 * The fields of an error, by the names its instances have them under: `message` is the error in
 * words, so a field of that name which is no text of Solidity is `message_`, with one more `_`
 * while the error has a field of that name.
 */
export const errorFieldsOf = (fields: Written): Fields => {
  const defined = fieldsOf(fields);
  const type = fields.message;
  if (type === undefined || type === string) return defined;
  let free = "message_";
  while (defined.names.includes(free)) free += "_";
  return { ...defined, names: defined.names.map((name) => (name === "message" ? free : name)) };
};

/** Values under the names of their fields. */
export const named = (
  names: ReadonlyArray<string>,
  values: ReadonlyArray<unknown>,
): { readonly [name: string]: unknown } =>
  Object.fromEntries(names.map((name, index) => [name, values[index]]));

/** What ABI bytes hold for the fields, by name. */
export const decode = (
  fields: Fields,
  data: Uint8Array,
): Result.Result<{ readonly [name: string]: unknown }, Failed> =>
  fields.refused === undefined
    ? Result.map(decodeParameters(fields.types, data), (values) => named(fields.names, values))
    : Result.fail(fields.refused);
