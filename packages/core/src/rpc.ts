/**
 * `@ethect/core/rpc`: the JSON-RPC layer. A typed definition per method and
 * per subscription kind, in the namespaces nodes and wallets serve, with the
 * shape of everything they take and return.
 */
// How a method and a subscription are defined.
export * as Method from "./rpc/Method.ts";
export * as Subscription from "./rpc/Subscription.ts";

// The namespaces.
export * as Eth from "./rpc/namespaces/Eth.ts";
export * as Net from "./rpc/namespaces/Net.ts";
export * as Web3 from "./rpc/namespaces/Web3.ts";
export * as Txpool from "./rpc/namespaces/Txpool.ts";
export * as Debug from "./rpc/namespaces/Debug.ts";
export * as Wallet from "./rpc/namespaces/Wallet.ts";
export * as BundlerRpc from "./rpc/namespaces/BundlerRpc.ts";
export * as PaymasterRpc from "./rpc/namespaces/PaymasterRpc.ts";
export * as Anvil from "./rpc/namespaces/Anvil.ts";
export * as Evm from "./rpc/namespaces/Evm.ts";

// The shapes: a block to ask at, then what is on chain.
export * as BlockId from "./rpc/shapes/BlockId.ts";
export * as AccessList from "./rpc/shapes/chain/AccessList.ts";
export * as Account from "./rpc/shapes/chain/Account.ts";
export * as Authorization from "./rpc/shapes/chain/Authorization.ts";
export * as Block from "./rpc/shapes/chain/Block.ts";
export * as BlockAccessList from "./rpc/shapes/chain/BlockAccessList.ts";
export * as FeeHistory from "./rpc/shapes/chain/FeeHistory.ts";
export * as Filter from "./rpc/shapes/chain/Filter.ts";
export * as Log from "./rpc/shapes/chain/Log.ts";
export * as Proof from "./rpc/shapes/chain/Proof.ts";
export * as Receipt from "./rpc/shapes/chain/Receipt.ts";
export * as Transaction from "./rpc/shapes/chain/Transaction.ts";
export * as Withdrawal from "./rpc/shapes/chain/Withdrawal.ts";

// What a caller asks the EVM to run.
export * as BlockOverride from "./rpc/shapes/execution/BlockOverride.ts";
export * as Simulate from "./rpc/shapes/execution/Simulate.ts";
export * as StateOverride from "./rpc/shapes/execution/StateOverride.ts";
export * as TransactionRequest from "./rpc/shapes/execution/TransactionRequest.ts";

// What a traced execution did.
export * as CallFrame from "./rpc/shapes/tracing/CallFrame.ts";
export * as Prestate from "./rpc/shapes/tracing/Prestate.ts";
export * as StructLog from "./rpc/shapes/tracing/StructLog.ts";
export * as Trace from "./rpc/shapes/tracing/Trace.ts";

// What a node says of itself, and takes when it is a test node.
export * as Capabilities from "./rpc/shapes/node/Capabilities.ts";
export * as ChainConfig from "./rpc/shapes/node/ChainConfig.ts";
export * as MineOptions from "./rpc/shapes/node/MineOptions.ts";
export * as MinedBlock from "./rpc/shapes/node/MinedBlock.ts";
export * as NodeInfo from "./rpc/shapes/node/NodeInfo.ts";
export * as NodeMetadata from "./rpc/shapes/node/NodeMetadata.ts";
export * as SyncStatus from "./rpc/shapes/node/SyncStatus.ts";
export * as TransactionPool from "./rpc/shapes/node/TransactionPool.ts";

// What a wallet takes and answers.
export * as Calls from "./rpc/shapes/wallet/Calls.ts";
export * as CallsStatus from "./rpc/shapes/wallet/CallsStatus.ts";
export * as ExecutionPermission from "./rpc/shapes/wallet/ExecutionPermission.ts";
export * as Permission from "./rpc/shapes/wallet/Permission.ts";
export * as PermissionGrant from "./rpc/shapes/wallet/PermissionGrant.ts";
export * as SubAccount from "./rpc/shapes/wallet/SubAccount.ts";
export * as WalletAsset from "./rpc/shapes/wallet/WalletAsset.ts";
export * as WalletCapabilities from "./rpc/shapes/wallet/WalletCapabilities.ts";
export * as WalletChain from "./rpc/shapes/wallet/WalletChain.ts";
export * as WatchAsset from "./rpc/shapes/wallet/WatchAsset.ts";

// What an ERC-4337 bundler and a paymaster take and answer.
export * as PaymasterData from "./rpc/shapes/bundler/PaymasterData.ts";
export * as UserOperation from "./rpc/shapes/bundler/UserOperation.ts";
