/** Sending alone: it imports the module `Tx` by its own path, and never `@ethect/core`. */
import * as Err from "@ethect/core/Err";
import * as Tx from "@ethect/core/Tx";
import { Schema } from "effect";

export const send = Tx.send;
export const receiptsOf = (pending: Tx.Pending) => Tx.wait(pending);
// where a transaction stands now, and a pending as text and back
export const receiptOf = Tx.receipt;
export const receiptWith = <const Errors extends NonNullable<Tx.ReceiptOptions["errors"]>>(
  hash: Parameters<typeof Tx.receipt>[0],
  errors: Errors,
) => Tx.receipt(hash, { errors });
export const stored = (pending: Tx.Pending) => Tx.fromJson(Tx.toJson(pending));
export const shown = (pending: Tx.Pending) => `Sent: ${Tx.id(pending)}`;
// a pending as a field of data of one's own
export const Submitted = Schema.Struct({ id: Schema.String, pending: Tx.Pending });
export const withPending = <const Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.Struct({ ...fields, pending: Tx.Pending });
export const planOf = <const Calls extends Parameters<typeof Tx.plan>[0]>(calls: Calls) =>
  Tx.plan(calls);
// with the method named, a gas limit per call that is always there
export const limitsOf = <const Calls extends Parameters<typeof Tx.plan>[0]>(calls: Calls) =>
  Tx.simulate(calls, { method: "simulateV1" });
// what a send fails with, as Schemas of one's own
export const Unsent = Schema.Union([Err.schema(Tx.Dropped), Err.schema(Tx.Unsupported)]);
export const orDropped = <const S extends Schema.Top>(schema: S) =>
  Schema.Union([schema, Err.schema(Tx.Dropped)]);
export const Reverted = Schema.Union([
  Err.schema(Tx.Reverted),
  Tx.Reverted.schema([]),
  Err.schema(Tx.Partial),
]);
export const revertedOf = <const Errors extends Parameters<typeof Tx.Reverted.schema>[0]>(
  errors: Errors,
) => Tx.Reverted.schema(errors);
