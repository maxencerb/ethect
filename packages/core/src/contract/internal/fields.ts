/** Fields by name: those of an error, of an event, and the several values a function returns. */
import { Result } from "effect";
import { decodeParameters, encodeParameters, type Failed } from "../../abi/codec/parameters.ts";
import { layoutOf, type Type } from "../../abi/Type.ts";
import { string } from "../../abi/types/elementary.ts";
import { type Fields as Written, struct } from "../../abi/types/struct.ts";
import { AbiError } from "../../errors/AbiError.ts";
import { abiError, about } from "../../internal/abiError.ts";
import { inLine, shown } from "./text.ts";

/** The names of fields and their types, in the order they are written in. */
export interface Fields {
  readonly names: ReadonlyArray<string>;
  readonly types: ReadonlyArray<Type<any, any>>;
  /**
   * Why they are not the fields of a definition, when they are not: every use of it fails with
   * this.
   */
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
    refused: layout?.kind === "invalid" ? abiError("InvalidDefinition", layout.reason) : undefined,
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

/** The values of fields, in order: what {@link named} is given to make them. */
export const valuesOf = (names: ReadonlyArray<string>, fields: unknown): ReadonlyArray<unknown> =>
  names.map((name) => (fields as Record<string, unknown> | null)?.[name]);

/** The ABI bytes of the fields, from their values by name. */
export const encode = (fields: Fields, values: unknown): Result.Result<Uint8Array, Failed> =>
  fields.refused === undefined
    ? encodeParameters(fields.types, valuesOf(fields.names, values))
    : Result.fail(fields.refused);

/**
 * Which field a failure is about, and what its type said of its value. The types are encoded
 * together, where each has a place and no name: they are tried again one at a time. No field when
 * none of them fails alone.
 */
export const refusalOf = (
  { names, types }: Pick<Fields, "names" | "types">,
  values: ReadonlyArray<unknown>,
  failure: Failed,
): readonly [field: string | undefined, failure: Failed] => {
  for (let index = 0; index < names.length; index++) {
    const alone = encodeParameters([types[index]!], [values[index]]);
    if (Result.isFailure(alone)) return [names[index], alone.failure];
  }
  return [undefined, failure];
};

/**
 * What an error or an event does not encode for, as an `AbiError` that says which one, and which
 * of its fields. Their classes do not say what a type of your own among their fields fails with,
 * so its error is in the message.
 */
export const refusedBy = (
  name: string,
  fields: Fields,
  values: unknown,
  failure: Failed,
): AbiError => {
  const [field, why] =
    fields.refused === undefined
      ? refusalOf(fields, valuesOf(fields.names, values), failure)
      : [undefined, fields.refused];
  const at = field === undefined ? name : `${name}: ${field}`;
  if (why instanceof AbiError) return about(at, why);
  const { error } = why;
  // words are given as they are, and not between quotes
  const words = error instanceof Error ? error.message || error.name : error;
  const reason = typeof words === "string" ? inLine(words) : shown(words);
  return abiError("InvalidValue", `${at}: a type of your own refused a value: ${reason}`);
};

/** What ABI bytes hold for the fields, by name. */
export const decode = (
  fields: Fields,
  data: Uint8Array,
): Result.Result<{ readonly [name: string]: unknown }, Failed> =>
  fields.refused === undefined
    ? Result.map(decodeParameters(fields.types, data), (values) => named(fields.names, values))
    : Result.fail(fields.refused);
