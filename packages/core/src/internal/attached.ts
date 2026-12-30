/**
 * The capabilities a wallet attaches to an answer about calls it took. Those of an answer say
 * nothing a program needs to go on, so none of them costs the answer: one that is no object is left
 * out, and all of them are when they are no object together.
 */
import { Predicate, Schema, SchemaGetter } from "effect";
import * as WalletCapabilities from "../rpc/shapes/wallet/WalletCapabilities.ts";
import { ifValid } from "./schema.ts";

const isCapability = (entry: [string, unknown]): entry is [string, Record<string, unknown>] =>
  Predicate.isObject(entry[1]);

export const attached = ifValid(
  Schema.Record(Schema.String, Schema.Unknown).pipe(
    Schema.decodeTo(WalletCapabilities.schema, {
      decode: SchemaGetter.transform((all) =>
        Object.fromEntries(Object.entries(all).filter(isCapability)),
      ),
      encode: SchemaGetter.passthrough({ strict: false }),
    }),
  ),
);
