/** Fields by name: those of an error, of an event, and the several values a function returns. */
import { Result } from "effect";
import { decodeParameters, encodeParameters, type Failed } from "../../abi/codec/parameters.ts";
import { layoutOf, type Type } from "../../abi/Type.ts";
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

/** Values under the names of their fields. */
export const named = (
  names: ReadonlyArray<string>,
  values: ReadonlyArray<unknown>,
): { readonly [name: string]: unknown } =>
  Object.fromEntries(names.map((name, index) => [name, values[index]]));

/** The values of fields, in order: what {@link named} is given to make them. */
export const valuesOf = (names: ReadonlyArray<string>, fields: unknown): ReadonlyArray<unknown> =>
  names.map((name) => (fields as Record<string, unknown> | null)?.[name]);

/** The ABI bytes of the fields, from their values by name. */
export const encode = (fields: Fields, values: unknown): Result.Result<Uint8Array, Failed> =>
  fields.refused === undefined
    ? encodeParameters(fields.types, valuesOf(fields.names, values))
    : Result.fail(fields.refused);

/**
 * What an error or an event does not encode for, as an `AbiError` that says which one. Their
 * classes do not say what a type of your own among their fields fails with, so its error is in
 * the message.
 */
export const refusedBy = (name: string, failure: Failed): AbiError => {
  if (failure instanceof AbiError) return new AbiError({ message: `${name}: ${failure.message}` });
  const { error } = failure;
  const why = error instanceof Error ? error.message || error.name : String(error);
  return new AbiError({ message: `${name}: a type of your own refused a value: ${why}` });
};

/** What ABI bytes hold for the fields, by name. */
export const decode = (
  fields: Fields,
  data: Uint8Array,
): Result.Result<{ readonly [name: string]: unknown }, Failed> =>
  fields.refused === undefined
    ? Result.map(decodeParameters(fields.types, data), (values) => named(fields.names, values))
    : Result.fail(fields.refused);
