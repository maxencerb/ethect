/**
 * The wallet namespace: what a wallet serves through an EIP-1193 provider such
 * as `window.ethereum`. The `eth_` methods a wallet shares with a node are the
 * definitions of the `eth` namespace, re-exported.
 */
import { Schema } from "effect";
import * as Address from "../../primitives/Address.ts";
import * as Calls from "../shapes/wallet/Calls.ts";
import * as CallsStatus from "../shapes/wallet/CallsStatus.ts";
import * as ExecutionPermission from "../shapes/wallet/ExecutionPermission.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import type { _ } from "../../internal/names.ts";
import * as Method from "../Method.ts";
import * as Permission from "../shapes/wallet/Permission.ts";
import * as PermissionGrant from "../shapes/wallet/PermissionGrant.ts";
import * as Quantity from "../../primitives/Quantity.ts";
import * as SubAccount from "../shapes/wallet/SubAccount.ts";
import * as TransactionRequest from "../shapes/execution/TransactionRequest.ts";
import * as WalletAsset from "../shapes/wallet/WalletAsset.ts";
import * as WalletCapabilities from "../shapes/wallet/WalletCapabilities.ts";
import * as WalletChain from "../shapes/wallet/WalletChain.ts";
import * as WatchAsset from "../shapes/wallet/WatchAsset.ts";
import { optional } from "../../internal/schema.ts";

export {
  accounts,
  chainId,
  estimateGas,
  fillTransaction,
  sendRawTransaction,
  sendRawTransactionSync,
  sendTransaction,
  sign,
  signTransaction,
  signTypedDataV4,
  syncing,
} from "./Eth.ts";

// `null` by the EIPs. Whatever a wallet answers instead is ignored: the call succeeded.
const Nothing = Schema.Void;

// --- accounts -------------------------------------------------------------

/** Asks the user to connect accounts to the app; returns the ones they chose (EIP-1102). */
export const requestAccounts = Method.make()(
  "eth_requestAccounts",
  [],
  Schema.Array(Address.wireSchema),
);

/**
 * Connects accounts and, in the same prompt, asks for capabilities such as
 * signing in (ERC-7846, a draft). `version` is the version of the method, `"1"`.
 */
export const connect = Method.make<[request: _]>()(
  "wallet_connect",
  [Schema.Struct({ version: Schema.String, capabilities: optional(WalletCapabilities.schema) })],
  Schema.Struct({
    accounts: Schema.Array(
      Schema.Struct({
        address: Address.wireSchema,
        // What a capability answers is its own: the ERC leaves it unknown.
        capabilities: optional(Schema.Record(Schema.String, Schema.Unknown)),
      }),
    ),
  }),
);

/** Disconnects the app's accounts and revokes what {@link connect} granted (ERC-7846, a draft). */
export const disconnect = Method.make()("wallet_disconnect", [], Nothing);

/**
 * Has the wallet create or track an account that its main account owns
 * (ERC-7895, a draft). `version` is the version of the method, `"1"`.
 */
export const addSubAccount = Method.make<[request: _]>()(
  "wallet_addSubAccount",
  [Schema.Struct({ version: Schema.String, account: SubAccount.payloadSchema })],
  SubAccount.schema,
);

// --- permissions ----------------------------------------------------------

/** The permissions the user gave the app (EIP-2255). */
export const getPermissions = Method.make()(
  "wallet_getPermissions",
  [],
  Schema.Array(Permission.schema),
);

/**
 * Asks the user for permissions, such as `{ eth_accounts: {} }`; returns the ones given (EIP-2255).
 */
export const requestPermissions = Method.make<[permissions: _]>()(
  "wallet_requestPermissions",
  [Permission.requestSchema],
  Schema.Array(Permission.schema),
);

/**
 * Gives permissions back, such as `{ eth_accounts: {} }` to disconnect. Not served by every wallet.
 */
export const revokePermissions = Method.make<[permissions: _]>()(
  "wallet_revokePermissions",
  [Permission.requestSchema],
  Nothing,
);

/**
 * Asks the user to let another account act for them, within limits, without a prompt each time
 * (ERC-7715, a draft). Returns what was granted, a permission for each one asked: its limits may be
 * others than those asked.
 */
export const requestExecutionPermissions = Method.makeByName<[requests: _]>()(
  "wallet_requestExecutionPermissions",
  Schema.Array(ExecutionPermission.requestSchema),
  Schema.Array(ExecutionPermission.schema),
);

/** The permissions the user granted and has not taken back (ERC-7715, a draft). */
export const getGrantedExecutionPermissions = Method.make()(
  "wallet_getGrantedExecutionPermissions",
  [],
  Schema.Array(ExecutionPermission.schema),
);

/** The permissions a wallet can grant, by type (ERC-7715, a draft). */
export const getSupportedExecutionPermissions = Method.make()(
  "wallet_getSupportedExecutionPermissions",
  [],
  ExecutionPermission.supportedSchema,
);

/** Takes back a permission, named by its `context` (ERC-7715, a draft). */
export const revokeExecutionPermission = Method.makeByName<[permission: _]>()(
  "wallet_revokeExecutionPermission",
  Schema.Struct({ permissionContext: Hex.schema }),
  Nothing,
);

/**
 * Asks the user to let a session key or account act for them, in the first form of ERC-7715. The
 * ERC has {@link requestExecutionPermissions} in its place.
 */
export const grantPermissions = Method.make<[request: _]>()(
  "wallet_grantPermissions",
  [PermissionGrant.payloadSchema],
  PermissionGrant.schema,
);

// --- chains and assets ----------------------------------------------------

/**
 * Asks the wallet to make a chain its active one (EIP-3326). A wallet that
 * does not know the chain fails with `UnrecognizedChain`: add it with
 * {@link addEthereumChain} first.
 */
export const switchEthereumChain = Method.make<[chain: _]>()(
  "wallet_switchEthereumChain",
  [Schema.Struct({ chainId: Quantity.numberSchema })],
  Nothing,
);

/** Suggests a chain for the wallet to add (EIP-3085). Adding it does not switch to it. */
export const addEthereumChain = Method.make<[chain: _]>()(
  "wallet_addEthereumChain",
  [WalletChain.schema],
  Nothing,
);

/**
 * Suggests a token for the wallet to track (EIP-747). `true` means the wallet
 * took the request, not that the user accepted it.
 */
export const watchAsset = Method.makeByName<[asset: _]>()(
  "wallet_watchAsset",
  WatchAsset.schema,
  Schema.Boolean,
);

/** The assets the wallet holds for an account, by chain (ERC-7811, a draft). */
export const getAssets = Method.make<[filter: _]>()(
  "wallet_getAssets",
  [WalletAsset.filterSchema],
  WalletAsset.byChainSchema,
);

// --- signing and sending --------------------------------------------------

/**
 * Signs a message, given as its bytes, as an EIP-191 `personal_sign` message.
 * The message comes first and the account second, the reverse of `eth_sign`.
 */
export const personalSign = Method.make<[message: _, address: _]>()(
  "personal_sign",
  [Hex.schema, Address.wireSchema],
  Hex.schema,
);

/**
 * `eth_sendTransaction` under the name some wallets serve it by instead: the
 * one to try when they answer the other with `MethodNotFound`.
 */
export const walletSendTransaction = Method.make<[request: _]>()(
  "wallet_sendTransaction",
  [TransactionRequest.schema],
  Hash.schema,
);

// --- call batches ---------------------------------------------------------

/** Asks the wallet to send a batch of calls; returns the id of the batch (EIP-5792). */
export const sendCalls = Method.make<[calls: _]>()(
  "wallet_sendCalls",
  [Calls.schema],
  Calls.resultSchema,
);

/** Where a batch sent with {@link sendCalls} stands, with its receipts once included. */
export const getCallsStatus = Method.make<[id: _]>()(
  "wallet_getCallsStatus",
  [Schema.String],
  CallsStatus.schema,
);

/** Has the wallet show the user where a batch sent with {@link sendCalls} stands. */
export const showCallsStatus = Method.make<[id: _]>()(
  "wallet_showCallsStatus",
  [Schema.String],
  Nothing,
);

/**
 * What the wallet can do for an account, on the given chains or on all it
 * supports: whether it runs batches atomically, sponsors gas, and so on.
 */
export const getCapabilities = Method.make<[address: _, chainIds?: _]>()(
  "wallet_getCapabilities",
  [Address.wireSchema, optional(Schema.Array(Quantity.numberSchema))],
  WalletCapabilities.byChainSchema,
);
