/**
 * The methods `Wallet.handle` answers, which a session has unless the wallet says otherwise.
 *
 * `eth_sign` is not one of them: it signs any 32 bytes, a transaction included, and shows nothing
 * of them. `personal_sign` does what an app needs of it.
 */
export const methods: ReadonlyArray<string> = [
  "eth_accounts",
  "eth_requestAccounts",
  "eth_chainId",
  "personal_sign",
  "eth_signTypedData_v4",
  "eth_signTransaction",
  "eth_sendTransaction",
  "wallet_sendCalls",
  "wallet_getCallsStatus",
  "wallet_getCapabilities",
];

/** Those that change nothing and sign nothing: nobody has to be asked. */
export const reads: ReadonlySet<string> = new Set([
  "eth_accounts",
  "eth_requestAccounts",
  "eth_chainId",
  "wallet_getCallsStatus",
  "wallet_getCapabilities",
]);
