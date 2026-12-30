/** The entry points, and nothing else, as an application's resolver finds them. */
import * as Core from "@ethect/core";
import * as Chains from "@ethect/core/chains";
import * as Coinbase from "@ethect/core/coinbase";
import * as Names from "@ethect/core/ens";
import * as Phrases from "@ethect/core/mnemonic";
import * as English from "@ethect/core/mnemonic/english";
import * as OpStack from "@ethect/core/op-stack";
import * as Accounts from "@ethect/core/erc4337";
import * as Rpc from "@ethect/core/rpc";
import * as Safes from "@ethect/core/safe";
import * as SignIn from "@ethect/core/siwe";
import * as Testing from "@ethect/core/testing";
// @ts-expect-error the modules are reached through the entry points, not one by one
import type * as Deep from "@ethect/core/rpc/namespaces/Eth";
import { expectType, type Same } from "./assert.js";

export type { Deep };

type Values = "Amount" | "Address" | "Hash" | "Hex" | "Quantity" | "Rlp";
type Contracts = "Abi" | "Fn" | "Err" | "Ev" | "Revert" | "Contract" | "Call" | "Deploy";
type Standards = "Erc20" | "Erc721" | "Erc1155" | "Erc6909" | "Erc4626" | "Erc165";
type Sending = "Tx" | "Signer" | "SignOnly" | "Keystore" | "Wallets" | "Connection";
type Signed = "Signature" | "Transaction" | "TypedData" | "Delegation" | "Blob";
type Nodes = "Block" | "Chain" | "Eip1193" | "Transport";
type Errors = "CodecError" | "RpcError" | "TransportError";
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

// the chains, each a constant of its own: a program ships the ones it names
type Mainnets =
  | "mainnet"
  | "base"
  | "optimism"
  | "unichain"
  | "arbitrum"
  | "polygon"
  | "bsc"
  | "avalanche"
  | "gnosis"
  | "linea"
  | "scroll"
  | "mantle"
  | "celo"
  | "worldchain"
  | "ink"
  | "soneium"
  | "zora"
  | "katana"
  | "berachain"
  | "sonic"
  | "monad"
  | "hyperEvm"
  | "plasma"
  | "robinhood"
  | "arc"
  | "stable"
  | "xLayer"
  | "flare"
  | "cronos"
  | "rootstock"
  | "rise"
  | "morph"
  | "sei"
  | "fraxtal"
  | "megaeth"
  | "ronin"
  | "pulsechain"
  | "injective"
  | "etherlink"
  | "immutableZkEvm"
  | "manta"
  | "taiko"
  | "opBNB"
  | "kaia"
  | "apeChain"
  | "coreDao"
  | "kava"
  | "flowMainnet"
  | "citrea"
  | "fluent"
  | "aurora";
type Testnets =
  | "sepolia"
  | "hoodi"
  | "baseSepolia"
  | "optimismSepolia"
  | "unichainSepolia"
  | "arbitrumSepolia"
  | "polygonAmoy"
  | "bscTestnet"
  | "avalancheFuji"
  | "lineaSepolia"
  | "celoSepolia"
  | "gnosisChiado"
  | "mantleSepoliaTestnet"
  | "worldchainSepolia"
  | "inkSepolia"
  | "soneiumMinato"
  | "zoraSepolia"
  | "berachainBepolia"
  | "sonicTestnet"
  | "monadTestnet"
  | "plasmaTestnet"
  | "robinhoodTestnet"
  | "arcTestnet"
  | "stableTestnet";
expectType<Same<keyof typeof Chains, Mainnets | Testnets | "anvil">>();
expectType<Same<(typeof Chains)[keyof typeof Chains], Core.Chain.Chain>>();
// the chains are an entry of their own: the main one has the module that makes one
expectType<Same<Extract<keyof typeof Core, keyof typeof Chains>, never>>();

// a wallet that is not of the browser is an entry of its own
expectType<Same<keyof typeof Coinbase, "CoinbaseWallet" | "Popup">>();

expectType<Same<keyof typeof Names, "Ens">>();
// names are an entry of their own: the main one has none of it
expectType<Same<Extract<keyof typeof Core, "Ens">, never>>();

expectType<Same<keyof typeof Phrases, "Mnemonic">>();
// and so is each word list: neither the main entry nor the one of the phrases has it
expectType<Same<keyof typeof English, "english">>();
expectType<Same<(typeof English)["english"], Phrases.Mnemonic.Wordlist>>();
expectType<Same<Extract<keyof typeof Core, "Mnemonic">, never>>();
expectType<Same<keyof typeof SignIn, "Siwe" | "Recap">>();
// signing in is an entry of its own: the main one has none of it
expectType<Same<Extract<keyof typeof Core, keyof typeof SignIn>, never>>();
// and so are Safe accounts
expectType<Same<keyof typeof Safes, "Safe" | "SafeApp" | "SafeQueue">>();
expectType<Same<Extract<keyof typeof Core, "Safe" | "SafeApp" | "SafeQueue">, never>>();
// and so is what a chain of the OP Stack adds: three modules, and its contracts
type Crossing = "Deposit" | "Withdrawal" | "Fee";
type Predeployed = "OptimismPortal" | "GasPriceOracle" | "MintableErc20";
expectType<Same<keyof typeof OpStack, Crossing | Predeployed>>();
expectType<Same<Extract<keyof typeof Core, keyof typeof OpStack>, never>>();

// smart accounts are an entry of their own too, and so is what serves them
type Paying = "Bundler" | "Paymaster" | "Passkey";
expectType<Same<keyof typeof Accounts, "SmartAccount" | "UserOperation" | "EntryPoint" | Paying>>();
expectType<Same<Extract<keyof typeof Core, keyof typeof Accounts>, never>>();

type Doubles =
  | "AnvilNode"
  | "MockProvider"
  | "TestBundler"
  | "TestCoinbase"
  | "TestEns"
  | "TestPasskey"
  | "TestPaymaster"
  | "TestSafe"
  | "TestSigner"
  | "TestWallet";
expectType<Same<keyof typeof Testing, Doubles>>();
