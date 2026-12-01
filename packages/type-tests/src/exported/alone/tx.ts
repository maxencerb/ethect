/** Sending alone: it imports the module `Tx` by its own path, and never `@ethect/core`. */
import * as Tx from "@ethect/core/Tx";

export const send = Tx.send;
export const receiptsOf = (pending: Tx.Pending) => Tx.wait(pending);
// where a transaction stands now, and a pending as text and back
export const receiptOf = Tx.receipt;
export const receiptWith = <const Errors extends NonNullable<Tx.ReceiptOptions["errors"]>>(
  hash: Parameters<typeof Tx.receipt>[0],
  errors: Errors,
) => Tx.receipt(hash, { errors });
export const stored = (pending: Tx.Pending) => Tx.fromJson(Tx.toJson(pending));
export const planOf = <const Calls extends Parameters<typeof Tx.plan>[0]>(calls: Calls) =>
  Tx.plan(calls);
// with the method named, a gas limit per call that is always there
export const limitsOf = <const Calls extends Parameters<typeof Tx.plan>[0]>(calls: Calls) =>
  Tx.simulate(calls, { method: "simulateV1" });
