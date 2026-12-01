/** Sending alone: it imports the module `Tx` by its own path, and never `@ethect/core`. */
import * as Tx from "@ethect/core/Tx";

export const send = Tx.send;
export const receiptsOf = (pending: Tx.Pending) => Tx.wait(pending);
export const planOf = <const Calls extends Parameters<typeof Tx.plan>[0]>(calls: Calls) =>
  Tx.plan(calls);
// with the method named, a gas limit per call that is always there
export const limitsOf = <const Calls extends Parameters<typeof Tx.plan>[0]>(calls: Calls) =>
  Tx.simulate(calls, { method: "simulateV1" });
