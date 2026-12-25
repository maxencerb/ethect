<p align="center">
  <a href="https://ethect.dev">
    <img alt="ethect — Ethereum, on Effect." src="https://raw.githubusercontent.com/maxencerb/ethect/main/.github/assets/banner.svg" width="100%">
  </a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@ethect/core"><img alt="npm version" src="https://img.shields.io/npm/v/@ethect/core/alpha?label=npm&color=794db6"></a>
  <a href="https://www.npmjs.com/package/@ethect/core"><img alt="npm downloads" src="https://img.shields.io/npm/dm/@ethect/core?color=794db6"></a>
  <a href="https://github.com/maxencerb/ethect/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/maxencerb/ethect/ci.yml?branch=main&label=CI"></a>
  <img alt="TypeScript types" src="https://img.shields.io/npm/types/@ethect/core?color=794db6">
  <a href="https://github.com/maxencerb/ethect/blob/main/LICENSE"><img alt="MIT license" src="https://img.shields.io/npm/l/@ethect/core?color=794db6"></a>
  <a href="https://ethect.dev"><img alt="Documentation" src="https://img.shields.io/badge/docs-ethect.dev-794db6"></a>
</p>

# @ethect/core

A [viem](https://viem.sh) alternative built on [Effect](https://effect.website), with a near
zero-dependency state of mind.

It reads and writes contracts, sends transactions, follows events and connects wallets.

## Why

ethect is a TypeScript library for Ethereum built on Effect. A read of a contract is an effect,
a write is data, and a program is a description. Its type says what it returns, how it can
fail, and what it needs: a node and its reader, and someone who signs. Which node and which
signer is decided where the program runs.

- **Errors are values.** No effect throws. The custom error of a contract is a typed failure
  caught by its tag, and the compiler knows which failures you have not handled.
- **Tokens and vaults, with no ABI to write.** `Erc20`, `Erc721`, `Erc1155` and `Erc4626` are
  built in, and `Erc20` reads the symbol MKR answers in 32 bytes as it reads USDC's string. Any
  other contract comes from its signatures, or from the ABI you already have.
- **Reads merge by themselves.** Reads issued together leave as one multicall, at one block.
- **One line sends, with a key or with a wallet.** `Tx.send` signs, sends and waits. Several
  calls are one prompt on a wallet that batches, and one transaction from a key that delegates.
- **Every wallet in one list.** `Wallets.all` puts the extensions of a browser, a phone
  (WalletConnect), a passkey (Coinbase) and the Safe around the page side by side. The user picks one,
  and the program is the same.
- **A secret is never a string.** A private key is a `Redacted`, and so is a URL with a key in
  it: neither can end up in a log or in an error.
- **Two dependencies, both for cryptography.** `@noble/curves` for the secp256k1 signatures
  and `@noble/hashes` for the hashes. `effect` is its one peer dependency. Nothing else is
  installed with it.

## Install

```bash
npm install @ethect/core@alpha effect
```

It needs `effect` 4.2.1 or later, and it is ESM only. The library uses no Node API: what
depends on the platform comes from the layers you provide, such as `FetchHttpClient.layer`.

## A program

Read a balance of USDC, and send half of it.

```ts
import { Config, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Erc20, Signer, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

// The token at its address.
const usdc = Erc20(Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"));
const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

const program = Effect.gen(function* () {
  // A read is an effect: `yield*` runs it.
  const balance = yield* usdc.balanceOf(yield* Signer.address);
  // A write is data: `Tx.send` signs it, sends it and waits for its block.
  const receipt = yield* usdc.transfer(TO, balance / 2n).pipe(Tx.send);
  return { balance, block: receipt.blockNumber };
});

// A key and a node, both read from the environment as secrets.
const Script = Layer.unwrap(
  Effect.gen(function* () {
    const url = yield* Config.Redacted("RPC_URL");
    const key = yield* Config.Redacted("PRIVATE_KEY");
    return Layer.merge(Signer.privateKey(key), Transport.layer(mainnet.pipe(Transport.http(url))));
  }),
).pipe(Layer.provide(FetchHttpClient.layer));

const result = await program.pipe(Effect.provide(Script), Effect.runPromise);
```

`Effect.gen` is an `async` function, and `yield*` is its `await`. `Script` is a `Layer`: what
the program needs to run. `Transport.layer` gives the node and the reader that puts the reads
issued together in one multicall. `Effect.runPromise` runs it and gives a `Promise` of its result.

## What is in the box

| Import from                 | Holds                                                                                                 |
| --------------------------- | ----------------------------------------------------------------------------------------------------- |
| `@ethect/core`              | Contracts: `Abi`, `Fn`, `Err`, `Ev`, `Contract`, `Deploy`, and `Erc20`, `Erc721`, `Erc1155`,          |
|                             | `Erc4626`. `TypedData` declares what is signed                                                        |
|                             | Reads and sends: `Call`, `Tx`, `Signer`, `Signature`, `Transaction`, `Delegation`, `Blob`, `Block`    |
|                             | Keys and wallets: `Keystore`, `Wallets`, `Connection`, `Chain`                                        |
|                             | The base: `Transport`, the errors, `Amount`, `Address`, `Hex`, `Hash`, `Quantity`                     |
| `@ethect/core/chains`       | more than thirty chains, `mainnet` and `base` among them, with their public URLs and Multicall3       |
| `@ethect/core/coinbase`     | `CoinbaseWallet`, `Popup`: the passkey wallet of Coinbase                                             |
| `@ethect/core/ens`          | `Ens`: names                                                                                          |
| `@ethect/core/mnemonic`     | `Mnemonic`: seed phrases, and ten word lists, each an import of its own                               |
| `@ethect/core/erc4337`      | `SmartAccount`, `Bundler`, `Paymaster`, `Passkey`: smart accounts, and who pays for their gas         |
| `@ethect/core/op-stack`     | `Deposit`, `Withdrawal`, `Fee`: Base, OP Mainnet, Unichain and other chains of the OP Stack           |
| `@ethect/core/rpc`          | 170 JSON-RPC methods and 5 subscription kinds as typed functions, with the types they take and give   |
| `@ethect/core/safe`         | `Safe`: send from a Safe. `SafeQueue`: what waits for its owners. `SafeApp`: an app in Safe{Wallet}   |
| `@ethect/core/siwe`         | `Siwe`: Sign in with Ethereum, in a browser and on a server. `Recap`: what a sign-in grants           |
| `@ethect/core/testing`      | `AnvilNode`, `MockProvider`, `TestWallet`, `TestSafe`, `TestCoinbase`, `TestSigner`, `TestBundler`,   |
|                             | `TestPasskey`                                                                                         |
| `@ethect/core/experimental` | `FrameSigner`, `FrameTx`, `Frame`, `Prover`: frame transactions (EIP-8141), which no mainnet runs yet |

## Documentation

The documentation is at [ethect.dev](https://ethect.dev): a guide per thing to do, a reference
of every module, and a page per JSON-RPC method. Five pages to start with:

- [Quick start](https://ethect.dev/getting-started/quick-start/): read from a local node, then
  send it a transaction.
- [Read from a contract](https://ethect.dev/guides/contracts/) looks up a token balance.
- [Write to a contract](https://ethect.dev/guides/write-contract/) sends USDC and decodes the receipt.
- [Coming from viem](https://ethect.dev/getting-started/coming-from-viem/): each function you
  know, and its counterpart.
- [Why ethect](https://ethect.dev/getting-started/why-ethect/): what the package holds, and
  what it does not have.

## Status

Alpha: the versions are published under the `alpha` tag of npm, and the API can still change
from one to the next. Everything is tested against anvil, and the reads of the JSON-RPC layer
have also been run against Geth, reth, Erigon and Nethermind.

It has no React package. "Why ethect" has the whole list. The wallet of a phone is a package beside
it, [`@ethect/walletconnect`](https://www.npmjs.com/package/@ethect/walletconnect).

## License

[MIT](LICENSE)
