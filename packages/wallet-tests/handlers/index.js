/** What the tests use of each package, in one file once it is built. */
export {
  getCallsStatus,
  getCapabilities,
  processSendCalls,
  walletGetCallsStatus,
  walletGetCapabilities,
  walletSendCalls,
} from "@metamask/eip-5792-middleware";
export { createWalletMiddleware } from "@metamask/eth-json-rpc-middleware";
export { JsonRpcServer } from "@metamask/json-rpc-engine/v2";
export { createProviderError, handleProviderRequest } from "@rainbow-me/provider";
