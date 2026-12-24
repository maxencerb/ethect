/** The six entry points, and nothing else, as an application's resolver finds them. */
import * as Core from "@ethect/core";
import * as Chains from "@ethect/core/chains";
import * as Names from "@ethect/core/ens";
import * as Accounts from "@ethect/core/erc4337";
import * as Rpc from "@ethect/core/rpc";
import * as Testing from "@ethect/core/testing";
// @ts-expect-error the modules are reached through the entry points, not one by one
import type * as Deep from "@ethect/core/rpc/namespaces/Eth";
import { expectType, type Same } from "./assert.js";

export type { Deep };

type Values = "Address" | "Hash" | "Hex" | "Quantity";
type Contracts = "Abi" | "Fn" | "Err" | "Ev" | "Revert" | "Contract" | "Call";
type Standards = "Erc20" | "Erc721" | "Erc1155" | "Erc4626";
type Sending = "Tx" | "Signer" | "Signing" | "Wallets" | "Connection";
type Signed = "Signature" | "Transaction" | "Delegation";
type Nodes = "Block" | "Chain" | "Eip1193" | "Transport";
type Errors = "AbiError" | "CodecError" | "RpcError" | "TransportError";
type Names = Values | Contracts | Standards | Sending | Signed | Nodes | Errors;
expectType<Same<keyof typeof Core, Names>>();

type Served = "Eth" | "Net" | "Web3" | "Txpool" | "Debug" | "Wallet" | "Anvil" | "Evm";
type Namespaces = Served | "BundlerRpc" | "PaymasterRpc";
expectType<Same<Extract<keyof typeof Rpc, Namespaces>, Namespaces>>();
expectType<Same<Extract<keyof typeof Rpc, "Method" | "Subscription">, "Method" | "Subscription">>();
// the values and the transports are the main entry's, and not also here. Two names are in both,
// each for two things: the blocks a program watches and the bytes of a transaction, and the shape
// of a block and of a transaction on the wire
expectType<Same<Extract<keyof typeof Rpc, keyof typeof Core>, "Block" | "Transaction">>();

// a few chains, each a constant of its own: a program ships the ones it names
type Mainnets = "mainnet" | "base" | "optimism" | "arbitrum" | "polygon";
type Testnets = "sepolia" | "baseSepolia" | "optimismSepolia" | "arbitrumSepolia";
expectType<Same<keyof typeof Chains, Mainnets | Testnets | "anvil">>();
expectType<Same<(typeof Chains)[keyof typeof Chains], Core.Chain.Chain>>();
// the chains are an entry of their own: the main one has the module that makes one
expectType<Same<Extract<keyof typeof Core, keyof typeof Chains>, never>>();

expectType<Same<keyof typeof Names, "Ens">>();
// names are an entry of their own: the main one has none of it
expectType<Same<Extract<keyof typeof Core, "Ens">, never>>();

// smart accounts are an entry of their own too, and so is what serves them
type Paying = "Bundler" | "Paymaster" | "Passkey";
expectType<Same<keyof typeof Accounts, "SmartAccount" | "UserOperation" | "EntryPoint" | Paying>>();
expectType<Same<Extract<keyof typeof Core, keyof typeof Accounts>, never>>();

type Fixtures = "AnvilNode" | "MockProvider" | "TestSigner" | "TestWallet";
expectType<Same<keyof typeof Testing, Fixtures | "TestBundler" | "TestPasskey">>();
