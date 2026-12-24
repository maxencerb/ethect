/** What each known error code means, by the standard that defines it. */
export const codes = {
  // JSON-RPC 2.0
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
  // EIP-1474
  InvalidInput: -32000,
  ResourceNotFound: -32001,
  ResourceUnavailable: -32002,
  TransactionRejected: -32003,
  MethodNotSupported: -32004,
  LimitExceeded: -32005,
  JsonRpcVersionNotSupported: -32006,
  // execution-apis, for `eth_simulateV1`
  ExecutionError: -32015,
  ExecutionTimeout: -32016,
  NonceTooLow: -38010,
  NonceTooHigh: -38011,
  BaseFeeTooLow: -38012,
  IntrinsicGasTooLow: -38013,
  InsufficientFunds: -38014,
  BlockGasLimitExceeded: -38015,
  BlockNumberNotIncreasing: -38020,
  BlockTimestampNotIncreasing: -38021,
  MovePrecompileToSelf: -38022,
  SenderNotEoa: -38024,
  MaxInitCodeSizeExceeded: -38025,
  ClientLimitExceeded: -38026,
  // EIP-7966, for `eth_sendRawTransactionSync`: `data` is the transaction's
  // hash for the first two, and the nonce the node expected for the third
  TransactionNotMinedInTime: 4,
  TransactionNotReady: 5,
  NonceGap: 6,
  // EIP-1193
  UserRejectedRequest: 4001,
  Unauthorized: 4100,
  UnsupportedMethod: 4200,
  Disconnected: 4900,
  ChainDisconnected: 4901,
  // What wallets answer `wallet_switchEthereumChain` with for a chain they do
  // not have, after MetaMask: no EIP defines it.
  UnrecognizedChain: 4902,
  // EIP-4444
  PrunedHistoryUnavailable: 4444,
  // EIP-5792
  UnsupportedNonOptionalCapability: 5700,
  UnsupportedChainId: 5710,
  DuplicateId: 5720,
  UnknownBundleId: 5730,
  BundleTooLarge: 5740,
  AtomicReadyWalletRejectedUpgrade: 5750,
  AtomicityNotSupported: 5760,
  // ERC-7769, for the methods of a bundler. The ninth, -32521, is a revert: `RpcError` reads it.
  EntryPointRejected: -32500,
  PaymasterRejected: -32501,
  ForbiddenOpcode: -32502,
  OperationExpired: -32503,
  Throttled: -32504,
  StakeTooLow: -32505,
  AggregatorNotSupported: -32506,
  OperationSignatureInvalid: -32507,
  PaymasterDepositTooLow: -32508,
} as const;
