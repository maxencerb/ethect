/**
 * The Schemas of the package's own errors that are no Schema: built the first time one is
 * asked for, then kept. Each is its own definition, so a program ships the ones it reaches and
 * none of the custom errors' machinery.
 *
 * Written, an error is its tag and its fields; read back, it is an instance of its class, so
 * `instanceof`, its message and `catchTag` work on both sides.
 */
import { Schema, SchemaGetter } from "effect";
import { AbiError } from "../../errors/AbiError.ts";
import { CodecError } from "../../errors/CodecError.ts";
import { RpcError } from "../../errors/RpcError.ts";
import * as Hex from "../../primitives/Hex.ts";
import { SignerError, SignerRejected } from "../../signer/errors.ts";
import * as Revert from "../Revert.ts";

export type Tagged = new (fields: any) => { readonly _tag: string };

/** The instances of a class as their tag and fields, read back as the class. */
export const ofClass = (Class: Tagged, tag: string, fields: Schema.Struct.Fields): Schema.Top => {
  const names = Object.keys(fields);
  return Schema.instanceOf(Class).pipe(
    Schema.encodeTo(Schema.TaggedStruct(tag, fields), {
      decode: SchemaGetter.transform((value: { readonly [field: string]: unknown }) => {
        const { _tag, ...rest } = value;
        return new Class(rest);
      }),
      encode: SchemaGetter.transform((error: object) => {
        const encoded: { [field: string]: unknown } = { _tag: tag };
        for (const name of names) {
          const value = (error as { readonly [field: string]: unknown })[name];
          if (value !== undefined) encoded[name] = value;
        }
        return encoded as never;
      }),
    }),
  );
};

/** A Schema made the first time it is asked for. */
const once = <C extends Tagged>(
  Class: C,
  tag: string,
  fields: () => Schema.Struct.Fields,
  // written out, not under a name of this file: a program that exports a union of these names
  // each part, and could not name a type of this file
): (() => Schema.Codec<InstanceType<C>, { readonly _tag: string }>) => {
  let made: Schema.Top | undefined;
  return () => (made ??= ofClass(Class, tag, fields())) as never;
};

export const abiError = once(AbiError, "AbiError", () => ({ message: Schema.String }));

export const revertReason = once(Revert.Reason, "RevertReason", () => ({
  message: Schema.String,
}));

export const revertPanic = once(Revert.Panic, "RevertPanic", () => ({ code: Schema.Number }));

export const revertUnknown = once(Revert.Unknown, "RevertUnknown", () => ({
  selector: Hex.schema,
  data: Hex.schema,
}));

export const signerError = once(SignerError, "SignerError", () => ({
  reason: Schema.Literals([
    "Unauthorized",
    "ChainMismatch",
    "UnknownChain",
    "Disconnected",
    "InvalidKey",
    "UnknownBatch",
    "Unknown",
  ]),
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Union([RpcError, CodecError])),
}));

export const signerRejected = once(SignerRejected, "SignerRejected", () => ({
  message: Schema.String,
}));
