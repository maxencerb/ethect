/** The codes a wallet answers with, and the refusal of one. */
import { Refusal } from "../protocol/messages.ts";

export const codes = {
  /** A call reverted: the code of a node, with the revert data. */
  reverted: 3,
  /** EIP-1193. */
  rejected: 4001,
  unauthorized: 4100,
  unsupported: 4200,
  chainDisconnected: 4901,
  /** EIP-5792. */
  unsupportedCapability: 5700,
  duplicateId: 5720,
  unknownId: 5730,
  upgradeRejected: 5750,
  atomicityNotSupported: 5760,
  /** WalletConnect. */
  expired: 8000,
  /** EIP-1474. The first is what nodes refuse a transaction with. */
  invalidInput: -32000,
  tooMany: -32005,
  /** JSON-RPC. */
  invalidParams: -32602,
  internal: -32603,
} as const;

export const refusal = (code: number, message: string, data?: unknown): Refusal =>
  new Refusal({ code, message, ...(data === undefined ? {} : { data }) });

/** What is wrong is the wallet's, or it does not know what came of the request. */
export const internal = (message: string): Refusal => refusal(codes.internal, message);

/**
 * Why a session ends, as this wallet says it to the app. The other tabs of the wallet hear it too,
 * and know by these words that it was not the app.
 */
export const disconnected = { code: 6000, message: "The user disconnected in the wallet" } as const;
