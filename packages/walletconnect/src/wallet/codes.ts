/** The codes a wallet answers with. */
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
  /** EIP-1474. */
  tooMany: -32005,
  /** JSON-RPC. */
  invalidParams: -32602,
  internal: -32603,
} as const;
