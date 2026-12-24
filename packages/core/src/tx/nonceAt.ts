import type { Transactions } from "./Tx.ts";

/** The nonce a pending says that a transaction has: a signer that signs in the program says it. */
export const nonceAt = ({ nonces, fields }: Transactions, index: number): number | undefined =>
  nonces?.[index] ?? fields?.[index]?.nonce;
