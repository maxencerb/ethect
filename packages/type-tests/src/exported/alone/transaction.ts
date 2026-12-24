/** The bytes of transactions alone: `Transaction` by its own path, and never `@ethect/core`. */
import * as Transaction from "@ethect/core/Transaction";

const raw = `0x02${"11".repeat(64)}` as const;

export const parsed = Transaction.parse(raw);
export const parsedResult = Transaction.parseResult(raw);
export const from = Transaction.sender(raw);
export const fromResult = Transaction.senderResult(raw);

export const written = (transaction: Transaction.Unsigned) => Transaction.serialize(transaction);
export const signed = <const Given extends Transaction.Unsigned>(
  transaction: Given,
  signature: Parameters<typeof Transaction.hash>[1],
) => [
  Transaction.serialize(transaction, signature),
  Transaction.serializeResult(transaction, signature),
  Transaction.hash(transaction, signature),
  Transaction.hashResult(transaction, signature),
];
export const toSign = (transaction: Transaction.Unsigned) => Transaction.digest(transaction);
export const toSignResult = (transaction: Transaction.Unsigned) =>
  Transaction.digestResult(transaction);

export class Refused {
  readonly error = new Transaction.Error({ reason: { _tag: "InvalidBytes" }, message: "no bytes" });
}
