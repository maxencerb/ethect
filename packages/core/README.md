<p align="center">
  <a href="https://ethect.dev">
    <img alt="ethect — Ethereum, on Effect." src="https://raw.githubusercontent.com/maxencerb/ethect/main/.github/assets/banner.svg" width="100%">
  </a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@ethect/core"><img alt="npm version" src="https://img.shields.io/npm/v/@ethect/core/alpha?label=npm&color=794db6"></a>
  <a href="https://www.npmjs.com/package/@ethect/core"><img alt="npm downloads" src="https://img.shields.io/npm/dm/@ethect/core?color=794db6"></a>
  <a href="https://github.com/maxencerb/ethect/actions/workflows/release.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/maxencerb/ethect/release.yml?branch=main&label=CI"></a>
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
- **Tokens and vaults, with no ABI to write.** `Erc20`, `Erc721`, `Erc1155`, `Erc6909` and
  `Erc4626` are built in, and `Erc20` reads the symbol MKR answers in 32 bytes as it reads USDC's string. Any
  other contract comes from its signatures, or from the ABI you already have.
- **Reads merge by themselves.** Reads issued together leave as one multicall, at one block.
- **One line sends, with a key or with a wallet.** `Tx.send` signs, sends and waits. Several
  calls are one prompt on a wallet that batches, and one transaction from a key that delegates.
- **Every wallet in one list.** `Wallets.all` puts the extensions of a browser, a phone
  (WalletConnect), a passkey (Coinbase) and the Safe around the page side by side. The user picks one,
  and the program is the same.
- **A private key is never a string.** It is a `Redacted`, and so is the URL of a node read with
  `Config.Redacted`: neither ends up in a log or in an error.
- **Two dependencies, both for cryptography.** `@noble/curves` for the secp256k1 signatures
  and `@noble/hashes` for the hashes. `effect` is its one peer dependency. Nothing else is
  installed with it.

## Install

```bash
npm install @ethect/core@alpha effect
```

It needs `effect` 4.x from 4.2.2, and it is ESM only. The library uses no Node API: what
depends on the platform comes from the layers you provide, such as `FetchHttpClient.layer`.

## A program

Set `TO` to your recipient. Running this sends half your USDC balance on Ethereum.

```ts
import { Config, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Erc20, Signer, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

// The token at its address.
const usdc = Erc20(Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"));
const TO = Address.makeUnsafe("0x…"); // whom you pay

const program = Effect.gen(function* () {
  // A read is an effect: `yield*` runs it.
  const balance = yield* usdc.balanceOf(yield* Signer.address);
  // A write is data: `Tx.send` signs it, sends it and waits for its block.
  const receipt = yield* usdc.transfer(TO, balance / 2n).pipe(Tx.send);
  return { balance, block: receipt.blockNumber };
});

// A key and a node, both read from the environment as secrets.
const Script = Layer.merge(
  Signer.privateKeyConfig(Config.Redacted("PRIVATE_KEY")),
  Transport.layer(mainnet.pipe(Transport.httpConfig(Config.Redacted("RPC_URL")))),
).pipe(Layer.provide(FetchHttpClient.layer));

const result = await program.pipe(Effect.provide(Script), Effect.runPromise);
```

`Effect.gen` builds a program from a generator. `yield*` runs each effect when the program runs.
`Script` provides the signer, node and reader. `Effect.runPromise` resolves with the balance before
the transfer and the block it landed in, or rejects on failure.

## What is in the box

| Import from             | Holds                                                                                               |
| ----------------------- | --------------------------------------------------------------------------------------------------- |
| `@ethect/core`          | Contracts: `Abi`, `Fn`, `Err`, `Ev`, `Contract`, `Deploy`, and `Erc20`, `Erc721`, `Erc1155`,        |
|                         | `Erc6909`, `Erc4626`, `Erc165`. `TypedData` declares what is signed                                 |
|                         | Reads and sends: `Call`, `Tx`, `Signer`, `Signature`, `Transaction`, `Delegation`, `Blob`, `Block`  |
|                         | Keys and wallets: `Keystore`, `Wallets`, `Connection`, `Chain`                                      |
|                         | The base: `Transport`, the errors, `Amount`, `Address`, `Hex`, `Hash`, `Quantity`                   |
| `@ethect/core/chains`   | more than seventy chains, `mainnet` and `base` among them, with their public URLs and Multicall3    |
| `@ethect/core/coinbase` | `CoinbaseWallet`, `Popup`: the passkey wallet of Coinbase                                           |
| `@ethect/core/ens`      | `Ens`: names                                                                                        |
| `@ethect/core/mnemonic` | `Mnemonic`: seed phrases, and ten word lists, each an import of its own                             |
| `@ethect/core/erc4337`  | `SmartAccount`, `Bundler`, `Paymaster`, `Passkey`: smart accounts, and who pays for their gas       |
| `@ethect/core/op-stack` | `Deposit`, `Withdrawal`, `Fee`: Base, OP Mainnet, Unichain and other chains of the OP Stack         |
| `@ethect/core/rpc`      | 175 JSON-RPC methods and 5 subscription kinds as typed functions, with the types they take and give |
| `@ethect/core/safe`     | `Safe`: send from a Safe. `SafeQueue`: what waits for its owners. `SafeApp`: an app in Safe{Wallet} |
| `@ethect/core/siwe`     | `Siwe`: Sign in with Ethereum, in a browser and on a server. `Recap`: what a sign-in grants         |
| `@ethect/core/testing`  | `AnvilNode`, `MockProvider`, `TestWallet`, `TestSafe`, `TestCoinbase`, `TestSigner`, `TestBundler`, |
|                         | `TestPaymaster`, `TestPasskey`, `TestEns`                                                           |

## Documentation

The documentation is at [ethect.dev](https://ethect.dev): a guide per thing to do, a reference
of every module, and a page per JSON-RPC method. Five pages to start with:

- [Quick start](https://ethect.dev/getting-started/quick-start/): read a balance from
  Ethereum, then send a transaction to a node on your machine.
- [Read contracts](https://ethect.dev/guides/contracts/): one value, then many in one request.
- [Send a transaction](https://ethect.dev/guides/transactions/): a token, ether or several calls,
  with a key or the wallet of a user.
- [Coming from viem](https://ethect.dev/getting-started/coming-from-viem/): each function you
  know, and its counterpart.
- [Why ethect](https://ethect.dev/getting-started/why-ethect/): what the package holds, and
  what it does not have.

A coding agent finds the same in the package: [`AGENTS.md`](https://ethect.dev/getting-started/work-with-an-agent/),
the guides in `docs/`, and a few lines to paste so that it reads them.

## Status

Alpha: the versions are published under the `alpha` tag of npm, and the API can still change
from one to the next. Tests use mocks and anvil. Reads of the JSON-RPC layer have also been run
against Geth, reth, Erigon and Nethermind.

It has no React package. "Why ethect" has the whole list. Two packages go with it:

- [`@ethect/ui`](https://www.npmjs.com/package/@ethect/ui): a wallet button for any page, ready made.
- [`@ethect/walletconnect`](https://www.npmjs.com/package/@ethect/walletconnect): the wallet on a phone, by a code to scan.

## License

[MIT](LICENSE)
