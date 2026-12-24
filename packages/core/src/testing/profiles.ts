/**
 * The wallets `TestWallet` can answer as, each with the files its behaviour was
 * read in: links to their lines, at the commit of the release read. The weekly
 * drift check (`.github/workflows/wallet-drift.yml`) fetches each file at the
 * wallet's latest release, and fails when one differs.
 *
 * Plain data, with no import that runs: the drift check reads this file alone.
 */
import type { Profile } from "./TestWallet.ts";

const AMBIRE =
  "https://github.com/AmbireTech/extension/blob/93b1edbf05aee3c797aefcd469dd2f6cee528030";
const AMBIRE_COMMON =
  "https://github.com/AmbireTech/ambire-common/blob/f31674861f8e43ac3817ad6e8b22b542bd62c610";
const METAMASK_5792 =
  "https://github.com/MetaMask/core/blob/43778f437039209e1ff755897936cd6c3bf2fce9/packages/eip-5792-middleware";
const METAMASK_TX =
  "https://github.com/MetaMask/core/blob/5baecf3b96dafae29c3be692a0ab625f1b913a09/packages/transaction-controller";
const RAINBOW =
  "https://github.com/rainbow-me/browser-extension/blob/5caa9e2aaef2e28367d2e5c06f0b95db98e40451";
const RAINBOW_PROVIDER =
  "https://github.com/rainbow-me/provider/blob/dfceaa7fb049cc486de43fc7af1bf68b458d39b9";
const SAFE =
  "https://github.com/safe-global/safe-wallet-monorepo/blob/37ffe790823fb6c4b80cdd89b6126f3fa866f5fa/apps/web/src";
const RABBY = "https://github.com/RabbyHub/Rabby/blob/449bbbca69e34ed9508d13aacbf817ac22bdf254";

/** The wallets read so far. */
export const profiles: {
  /**
   * Ambire v7.0.2. Off-spec `wallet_getCallsStatus`, accounts looked up by exact case, 200 for
   * a reverted batch.
   */
  readonly ambire: Profile;
  /**
   * MetaMask's EIP-5792 middleware 4.1.1, on a chain missing from its EIP-7702 list: 5710 for
   * several calls, the chain left out of `wallet_getCapabilities`.
   */
  readonly metamask: Profile;
  /** Rainbow v1.6.11. `from` required, -32004 when the account cannot be delegated. */
  readonly rainbow: Profile;
  /** Rabby v0.94.18: no EIP-5792, -32601 for all three methods. Brave and Frame do the same. */
  readonly rabby: Profile;
  /**
   * Safe{Wallet} web-v1.117.0, connected by WalletConnect. The account is a contract:
   * `eth_sendTransaction` and `wallet_sendCalls` answer the hash its owners sign, which no node
   * knows, and only `wallet_getCallsStatus` says the transaction. Its owners sign at once here:
   * `TestSafe` is the one to play them.
   */
  readonly safe: Profile;
} = {
  ambire: {
    _tag: "Ambire",
    release: "v7.0.2",
    sources: [
      // wallet_getCapabilities: account state keyed by checksummed address, every chain answered
      `${AMBIRE}/src/common/modules/provider/ProviderController.ts#L489-L584`,
      // wallet_sendCalls answers the id of the account op, whatever id it was given
      `${AMBIRE}/src/common/modules/provider/ProviderController.ts#L586-L600`,
      `${AMBIRE_COMMON}/src/libs/accountOp/submittedAccountOp.ts#L230-L234`,
      // wallet_getCallsStatus: bare statuses, an object id, no chainId, 200 for a reverted batch
      `${AMBIRE}/src/common/modules/provider/ProviderController.ts#L602-L743`,
      `${AMBIRE_COMMON}/src/libs/5792/5792.ts#L1-L22`,
      // the receipt: a block number as ethers gives it, gasUsed through toBeHex
      `${AMBIRE_COMMON}/src/controllers/activity/activity.ts#L1834-L1840`,
      // a transaction from an account the app names, or none: no `from`, no account
      `${AMBIRE_COMMON}/src/controllers/requests/requests.ts#L2561`,
      `${AMBIRE_COMMON}/src/controllers/requests/requests.ts#L2636-L2665`,
      // permissions: asked for without a prompt, and listed only once they were
      `${AMBIRE}/src/common/modules/provider/ProviderController.ts#L1008-L1102`,
      // locked: a request waits for the password (what `silent` is for)
      `${AMBIRE}/src/common/modules/provider/rpcFlow.ts#L46-L78`,
    ],
  },
  metamask: {
    _tag: "MetaMask",
    release: "eip-5792-middleware 4.1.1, transaction-controller 74.6.0",
    sources: [
      // several calls: the chain of the app, then 5710 off the EIP-7702 list
      `${METAMASK_5792}/src/hooks/processSendCalls.ts#L256-L310`,
      `${METAMASK_5792}/src/hooks/processSendCalls.ts#L407-L441`,
      // wallet_getCapabilities: a chain that neither batches nor can upgrade is left out
      `${METAMASK_5792}/src/hooks/getCapabilities.ts#L81-L129`,
      // the chains it batches on: those of its EIP-7702 list, and no other
      `${METAMASK_TX}/src/utils/batch.ts#L199-L258`,
    ],
    eip7702: [],
  },
  rainbow: {
    _tag: "Rainbow",
    release: "v1.6.11, with @rainbow-me/provider 0.2.0",
    sources: [
      // wallet_sendCalls: version, chainId, calls, from and atomicRequired, or -32602
      `${RAINBOW_PROVIDER}/src/handleProviderRequest.ts#L612-L637`,
      `${RAINBOW_PROVIDER}/src/handleProviderRequest.ts#L516-L558`,
      // wallet_revokePermissions: done, then an error. The two others have no handler
      `${RAINBOW_PROVIDER}/src/handleProviderRequest.ts#L790-L799`,
      // METHOD_NOT_SUPPORTED is -32004
      `${RAINBOW_PROVIDER}/src/references/errorCodes.ts#L39-L42`,
      // an account it cannot delegate: -32004, for wallet_getCapabilities and wallet_sendCalls
      `${RAINBOW}/src/entries/background/handlers/handleProviderRequest.ts#L429-L447`,
      `${RAINBOW}/src/entries/background/handlers/handleProviderRequest.ts#L536-L546`,
      `${RAINBOW}/src/core/resources/delegations/featureStatus.ts#L42-L82`,
    ],
  },
  rabby: {
    _tag: "Rabby",
    release: "v0.94.18",
    sources: [
      // a method with no handler, other than eth_*: -32601
      `${RABBY}/src/background/controller/provider/rpcFlow.ts#L67-L92`,
      // the wallet_* handlers: none of EIP-5792, wallet_watchAsset answers nothing, and permissions
      // that only name their method
      `${RABBY}/src/background/controller/provider/controller.ts#L1645-L1839`,
    ],
  },
  safe: {
    _tag: "Safe",
    release: "web-v1.117.0",
    sources: [
      // a method it does not have goes to its node: no permissions, and no list of tokens
      `${SAFE}/services/safe-wallet-provider/index.ts#L211-L213`,
      // what a Safe transaction's state is as a status
      `${SAFE}/services/safe-wallet-provider/index.ts#L103-L117`,
      // a failure with no code: -32000
      `${SAFE}/services/safe-wallet-provider/index.ts#L256-L284`,
      // eth_sendTransaction: the hash the owners sign, unless it was executed at once
      `${SAFE}/services/safe-wallet-provider/index.ts#L342-L381`,
      // wallet_sendCalls, wallet_getCallsStatus: that hash as the id, one receipt per call
      `${SAFE}/services/safe-wallet-provider/index.ts#L418-L507`,
      // wallet_getCapabilities: the Safe's own address, compared as text
      `${SAFE}/services/safe-wallet-provider/index.ts#L513-L527`,
    ],
  },
};
