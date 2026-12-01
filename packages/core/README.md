# @ethect/core

A [viem](https://viem.sh) alternative built on [Effect](https://effect.website), with a near
zero-dependency state of mind.

It reads and writes contracts, sends transactions, follows events and connects wallets.

## Why

ethect is a TypeScript library for Ethereum built on Effect. A call to a contract is a value,
and a program is a description. Its type says what it returns, how it can fail, and what it
needs: a node, and someone who signs. Which node and which signer is decided where the program
runs.

- **Errors are values.** No effect throws. The custom error of a contract is a typed failure
  caught by its tag, and the compiler knows which failures you have not handled.
- **Tokens and vaults, with no ABI to write.** `Erc20`, `Erc721`, `Erc1155` and `Erc4626` are
  built in. Any other contract comes from its signatures, or from the ABI you already have.
- **Reads merge by themselves.** Reads issued together leave as one multicall, at one block.
- **One line sends, with a key or with a wallet.** `Tx.send` signs, sends and waits. Several
  calls are one prompt on a wallet that batches, and the same code elsewhere.
- **A secret is never a string.** A private key is a `Redacted`, and so is a URL with a key in
  it: neither can end up in a log or in an error.
- **Two dependencies, both for cryptography.** `@noble/curves` for the secp256k1 signatures
  and `@noble/hashes` for keccak-256. `effect` is its one peer dependency. Nothing else is
  installed with it.

## Install

```bash
npm install @ethect/core effect
```

It needs `effect` 4.1.7 or later, and it is ESM only. The library uses no Node API: what
depends on the platform comes from the layers you provide, such as `FetchHttpClient.layer`.

## A program

Read a balance of USDC, and send half of it.

```ts
import { Config, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Erc20, Signer, Transport, Tx } from "@ethect/core";

const usdc = Erc20.at(Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"));
const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

const program = Effect.gen(function* () {
  // A read: the call is the effect of reading it.
  const balance = yield* usdc.balanceOf(yield* Signer.address);
  // A write: the call is plain data. `Tx.send` signs it, sends it and waits for its block.
  const receipt = yield* Tx.send(usdc.transfer(TO, balance / 2n));
  return { balance, block: receipt.blockNumber };
});

// A key and a node, both read from the environment as secrets.
const Script = Layer.unwrap(
  Effect.gen(function* () {
    const url = yield* Config.Redacted("RPC_URL");
    const key = yield* Config.Redacted("PRIVATE_KEY");
    return Layer.merge(Signer.privateKey(key), Transport.http(url));
  }),
).pipe(Layer.provide(FetchHttpClient.layer));

const result = await program.pipe(Effect.provide(Script), Effect.runPromise);
```

`Effect.gen` is an `async` function, and `yield*` is its `await`. `Script` is a `Layer`: what
the program needs to run. `Effect.runPromise` runs it and gives a `Promise` of its result.

## What is in the box

| Import from            | Holds                                                                                               |
| ---------------------- | --------------------------------------------------------------------------------------------------- |
| `@ethect/core`         | Contracts: `Abi`, `Fn`, `Err`, `Ev`, `Contract`, and `Erc20`, `Erc721`, `Erc1155`, `Erc4626`        |
|                        | Reads and sends: `Call`, `Tx`, `Signer`, `Signature`, `Block`                                       |
|                        | Wallets: `Wallets`, `Connection`, `Chain`                                                           |
|                        | The base: `Transport`, the errors, `Address`, `Hex`, `Hash`, `Quantity`                             |
| `@ethect/core/ens`     | `Ens`: names                                                                                        |
| `@ethect/core/rpc`     | 161 JSON-RPC methods and 5 subscription kinds as typed functions, with the types they take and give |
| `@ethect/core/testing` | `AnvilNode`, `MockProvider`, `TestWallet`, `TestSigner`                                             |

## Documentation

The documentation is a site, in
[`apps/docs`](https://github.com/maxencerb/ethect/tree/main/apps/docs) of the repository: a
guide per thing to do, a reference of every module, and a page per JSON-RPC method. From the
repository, `vp run dev` serves it. Four pages to start with:

- [Quick start](https://github.com/maxencerb/ethect/blob/main/apps/docs/src/content/docs/getting-started/quick-start.mdx):
  read from a local node, then send it a transaction.
- [Read and write a contract](https://github.com/maxencerb/ethect/blob/main/apps/docs/src/content/docs/guides/contracts.mdx):
  the program above, a contract that is not a standard, and how to extend one.
- [Coming from viem](https://github.com/maxencerb/ethect/blob/main/apps/docs/src/content/docs/getting-started/coming-from-viem.mdx):
  each function you know, and its counterpart.
- [Why ethect](https://github.com/maxencerb/ethect/blob/main/apps/docs/src/content/docs/getting-started/why-ethect.mdx):
  what the package holds, and what it does not have.

## Status

Version 0.0.0: not released on npm yet, and the API can still change. Everything is tested
against anvil, and the reads of the JSON-RPC layer have also been run against Geth, reth,
Erigon and Nethermind.

It has no React package, no WalletConnect connector, no list of chains, and no unit helpers:
Effect's `BigDecimal` does that. "Why ethect" has the whole list.

## License

MIT
