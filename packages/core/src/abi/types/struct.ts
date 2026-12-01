import { Schema } from "effect";
import type { Solidity, TypeOf } from "../../internal/abi.ts";
import { laidOut, notAType, ofParts } from "../codec/layout.ts";
import { type Reference, reference, type Type } from "../Type.ts";

/** The fields of a struct, an error or an event, by name and in order. */
export type Fields = { readonly [name: string]: Type<any> };

/**
 * The struct of `fields`. Its layout is the fields of its schema, which reads
 * their names here, once, in the order they are written. Fields that are not
 * those of a struct still give one: every use of it fails, and says why.
 */
export const fieldsOf = (fields: Fields): Schema.Struct<Schema.Struct.Fields> => {
  const types = Reflect.ownKeys(fields).map((name) => fields[name as string]);
  return types.every(Schema.isSchema)
    ? ofParts(Schema.Struct(fields))
    : laidOut(Schema.Struct({}), notAType);
};

/** Named components, as a readonly object. The order of the fields is the order they are written in. */
export const struct = <const F extends Fields>(fields: F & Solidity<F>): Reference<TypeOf<F>> =>
  reference(fieldsOf(fields) as never);
