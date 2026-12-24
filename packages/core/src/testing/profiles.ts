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
  "https://github.com/AmbireTech/extension/blob/0dad3307d6e839bb04964b501e773e55bf723f4e";
const AMBIRE_COMMON =
  "https://github.com/AmbireTech/ambire-common/blob/29b6a016d9ade4d503ac671edd00fb418905084d";
const METAMASK =
  "https://github.com/MetaMask/metamask-extension/blob/41db38e6b39716b0b24951a2c0b755f7ca070427";
const METAMASK_5792 =
  "https://github.com/MetaMask/core/blob/43778f437039209e1ff755897936cd6c3bf2fce9/packages/eip-5792-middleware";
const METAMASK_TX =
  "https://github.com/MetaMask/core/blob/5baecf3b96dafae29c3be692a0ab625f1b913a09/packages/transaction-controller";
const RAINBOW =
  "https://github.com/rainbow-me/browser-extension/blob/5caa9e2aaef2e28367d2e5c06f0b95db98e40451";
const RAINBOW_PROVIDER =
  "https://github.com/rainbow-me/provider/blob/dfceaa7fb049cc486de43fc7af1bf68b458d39b9";
const RABBY = "https://github.com/RabbyHub/Rabby/blob/d36d50822499290717d8b483f03a97e78ce81707";

/** The wallets read so far. */
export const profiles: {
  /**
   * Ambire v7.3.2. Off-spec `wallet_getCallsStatus`, no batch for an account asked about in
   * another case than its checksum's, 200 for a reverted batch.
   */
  readonly ambire: Profile;
  /**
   * MetaMask's EIP-5792 middleware 4.1.1, on a chain missing from its EIP-7702 list: 5710 for
   * several calls, the chain left out of `wallet_getCapabilities`. On a chain the app gave it,
   * 4100 until the app asks for the accounts again.
   */
  readonly metamask: Profile;
  /**
   * Rainbow v1.6.11. `from` required, -32004 when the account cannot be delegated. A chain it does
   * not know is an invalid request, -32600, and a refused one is -32003. No permission to read.
   */
  readonly rainbow: Profile;
  /**
   * Rabby v0.94.21: no EIP-5792, -32601 for all three methods, as Brave and Frame. A chain it does
   * not know is an internal error that holds the 4902, and an account it is not on is -32602.
   */
  readonly rabby: Profile;
} = {
  ambire: {
    _tag: "Ambire",
    release: "v7.3.2",
    sources: [
      // wallet_getCapabilities: account state keyed by checksummed address, every chain answered
      `${AMBIRE}/src/common/modules/provider/ProviderController.ts#L498-L588`,
      // wallet_sendCalls answers the id of the account op, whatever id it was given
      `${AMBIRE}/src/common/modules/provider/ProviderController.ts#L591-L604`,
      `${AMBIRE_COMMON}/src/libs/accountOp/submittedAccountOp.ts#L249-L253`,
      // wallet_getCallsStatus: bare statuses, an object id, no chainId, 200 for a reverted batch
      `${AMBIRE}/src/common/modules/provider/ProviderController.ts#L606-L747`,
      `${AMBIRE_COMMON}/src/libs/5792/5792.ts#L1-L22`,
      // the receipt: a block number as ethers gives it, gasUsed through toBeHex
      `${AMBIRE_COMMON}/src/controllers/activity/activity.ts#L1944-L1948`,
      // a transaction from an account the app names, or none: no `from`, no account
      `${AMBIRE_COMMON}/src/controllers/requests/requests.ts#L2703-L2717`,
      // a batch runs on the chain it names: 4901 for one it does not know
      `${AMBIRE_COMMON}/src/controllers/requests/requests.ts#L2598-L2606`,
      // a chain without EIP-7702: an account that signs with a key has no batch there
      `${AMBIRE_COMMON}/src/libs/account/getBaseAccount.ts#L20-L34`,
      // a permission it names once the app asked for one
      `${AMBIRE}/src/common/modules/provider/ProviderController.ts#L1012-L1043`,
      `${AMBIRE}/src/common/modules/provider/ProviderController.ts#L1072-L1092`,
      // locked: a request waits for the password (what `silent` is for)
      `${AMBIRE}/src/common/modules/provider/rpcFlow.ts#L46-L79`,
    ],
  },
  metamask: {
    _tag: "MetaMask",
    release: "eip-5792-middleware 4.1.1, transaction-controller 74.6.0, extension v13.61.1",
    sources: [
      // several calls: the chain of the app, then 5710 off the EIP-7702 list
      `${METAMASK_5792}/src/hooks/processSendCalls.ts#L256-L310`,
      `${METAMASK_5792}/src/hooks/processSendCalls.ts#L407-L441`,
      // wallet_getCapabilities: a chain that neither batches nor can upgrade is left out
      `${METAMASK_5792}/src/hooks/getCapabilities.ts#L81-L129`,
      // the chains it batches on: those of its EIP-7702 list, and no other
      `${METAMASK_TX}/src/utils/batch.ts#L199-L258`,
      // 5750 is for an account it does not upgrade: a user who refuses gets 4001, as anywhere
      `${METAMASK_5792}/src/hooks/processSendCalls.ts#L580-L602`,
      // a chain the app gave it is permitted, and the accounts are those of the chains before
      `${METAMASK}/app/scripts/lib/rpc-method-middleware/handlers/ethereum-chain-utils.ts#L305-L325`,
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
      // METHOD_NOT_SUPPORTED is -32004
      `${RAINBOW_PROVIDER}/src/references/errorCodes.ts#L39-L42`,
      // an account it cannot delegate: -32004, for wallet_getCapabilities and wallet_sendCalls
      `${RAINBOW}/src/entries/background/handlers/handleProviderRequest.ts#L429-L447`,
      `${RAINBOW}/src/entries/background/handlers/handleProviderRequest.ts#L536-L546`,
      `${RAINBOW}/src/core/resources/delegations/featureStatus.ts#L42-L82`,
      // a chain it cannot delegate on, as one the app gave it: unsupported
      `${RAINBOW}/src/entries/background/handlers/handleProviderRequest.ts#L456-L483`,
      // a chain it does not know: INVALID_REQUEST, -32600
      `${RAINBOW_PROVIDER}/src/handleProviderRequest.ts#L404-L427`,
      // a chain the user refuses: TRANSACTION_REJECTED, -32003
      `${RAINBOW_PROVIDER}/src/handleProviderRequest.ts#L391-L399`,
      // a permission given back: the page is disconnected, then an internal error. Any other
      // wallet_ method it does not have: METHOD_NOT_SUPPORTED
      `${RAINBOW_PROVIDER}/src/handleProviderRequest.ts#L790-L818`,
    ],
  },
  rabby: {
    _tag: "Rabby",
    release: "v0.94.21",
    sources: [
      // a method with no handler, other than eth_*: -32601
      `${RABBY}/src/background/controller/provider/rpcFlow.ts#L99-L123`,
      // the wallet_* handlers: none of EIP-5792
      `${RABBY}/src/background/controller/provider/controller.ts#L1640-L1846`,
      // a chain it does not know: a 4902, which its content script sends on inside a -32603
      `${RABBY}/src/background/controller/provider/controller.ts#L1690-L1740`,
      // signing and sending: for the account it is on, or -32602
      `${RABBY}/src/background/controller/provider/controller.ts#L426-L428`,
      `${RABBY}/src/background/controller/provider/controller.ts#L611-L622`,
      `${RABBY}/src/background/controller/provider/controller.ts#L1408-L1412`,
    ],
  },
};
