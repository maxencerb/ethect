/**
 * A pending as a field of data of one's own, such as the arguments of a command or a message
 * kept by a framework. This file imports `Tx` and `Schema`. What a pending holds, its addresses
 * and its hashes, is of modules it does not import.
 */
import { Tx } from "@ethect/core";
import { Effect, Schema } from "effect";
import { user } from "./given.js";

// the arguments of a command, and the message that says it went out
export const Deposit = Schema.Struct({ amount: Schema.BigIntFromString, vault: Schema.String });
export const Submitted = Schema.Struct({ deposit: Deposit, pending: Tx.pendingSchema });
export const Remembered = Schema.Option(Tx.pendingSchema);

// one way, and the other
export const encodeSubmitted = Schema.encodeEffect(Submitted);
export const decodeSubmitted = Schema.decodeUnknownEffect(Submitted);
export const data = Schema.encodeEffect(Tx.pendingSchema)({
  _tag: "Handle",
  kind: "eip5792",
  id: "0x01",
  hashes: [],
  from: user,
  chainId: 1,
});
export const back = Effect.flatMap(data, Schema.decodeEffect(Tx.pendingSchema));

// a function of one's own over any fields: its type is said with the fields it is given
export const withPending = <const Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.Struct({ ...fields, pending: Tx.pendingSchema });
export const encodeWith = <const Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.encodeEffect(withPending(fields));
