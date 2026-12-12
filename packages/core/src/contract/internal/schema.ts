/**
 * The Schema of an error class that is no Schema: a custom error, or one of the package's.
 * Built when it is asked for, then kept: a program that never asks ships no Schema.
 */
import { Predicate, Schema } from "effect";
import type { AbiError as AbiErrorClass } from "../../errors/AbiError.ts";
import { AbiError } from "../../errors/AbiError.ts";
import { SignerError, SignerRejected } from "../../signer/errors.ts";
import type * as Err from "../Err.ts";
import * as Revert from "../Revert.ts";
import { definitionOf } from "./error.ts";
import * as Known from "./known.ts";
import { written } from "./written.ts";

/**
 * An error class `Err.schema` gives the Schema of: one `Err.make` built, one of the package's,
 * or a class that is a Schema already, which is given as it is.
 */
export type Schemable =
  | Err.Declared<any>
  | typeof AbiErrorClass
  | typeof Revert.Reason
  | typeof Revert.Panic
  | typeof Revert.Unknown
  | typeof SignerError
  | typeof SignerRejected
  | (Schema.Top & (new (value: any) => { readonly _tag: string }));

const schemas = new WeakMap<Function, Schema.Top>();

const build = (error: Function): Schema.Top => {
  if (Schema.isSchema(error)) return error;
  const definition = definitionOf(error);
  if (definition !== undefined) {
    const { names, types } = definition.fields;
    const fields = Object.fromEntries(
      names.flatMap((name, index) => (name === "_tag" ? [] : [[name, written(types[index]!)]])),
    );
    return Known.ofClass(error as Known.Tagged, definition.name, fields);
  }
  if (error === AbiError) return Known.abiError();
  if (error === Revert.Reason) return Known.revertReason();
  if (error === Revert.Panic) return Known.revertPanic();
  if (error === Revert.Unknown) return Known.revertUnknown();
  if (error === SignerError) return Known.signerError();
  if (error === SignerRejected) return Known.signerRejected();
  // a class neither the package nor `Err.make` built: its instances, which cross no wire
  return Schema.instanceOf(error as Known.Tagged);
};

/**
 * The Schema of an error class: one `Err.make` built, or one of the package's. Read back, an
 * error is an instance of its class. A class that is a Schema already is given as it is.
 *
 * ```ts
 * error: Schema.Union([Err.schema(EnforcedPause), Err.schema(AbiError.AbiError), Call.Error]),
 * ```
 */
export const schema = <C extends Schemable>(
  error: C,
  // written out, not under a name of this file: a program that exports what this gives names it
): Schema.Codec<InstanceType<C>, { readonly _tag: string }> => {
  let made = schemas.get(error);
  if (made === undefined) {
    made = Predicate.isFunction(error) ? build(error) : Schema.Never;
    schemas.set(error, made);
  }
  return made as never;
};
