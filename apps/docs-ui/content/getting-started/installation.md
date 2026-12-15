---
title: Installation
description: Install @ethect/core together with effect, its one peer dependency, and add the platform layer each transport needs.
---

Install `@ethect/core` together with `effect`, its one peer dependency.

:::Files
```sh title="npm"
npm install @ethect/core@alpha effect
```
```sh title="pnpm"
pnpm add @ethect/core@alpha effect
```
```sh title="bun"
bun add @ethect/core@alpha effect
```
```sh title="yarn"
yarn add @ethect/core@alpha effect
```
:::

## Requirements

| Requirement | Version | Notes |
| --- | --- | --- |
| `effect` | `^4.2.1` | Required peer dependency. ethect is built on Effect v4. |
| Dependencies | | Two, installed with the package: `@noble/curves` and `@noble/hashes`, for signatures and hashes. |
| TypeScript | | Types resolve under `moduleResolution` `nodenext` and `bundler`. Set `"strict": true`. |
| Type checker | | The package and consumer fixtures are checked with TypeScript 7, `bun check` and tsrs. |
| Module format | ESM | No CommonJS build: use `import`. |
| Runtime | | The library uses no Node API. It is tested on Node. |

## What each transport needs

A transport takes its network access from a layer you provide, which is how one library runs
on every platform.

| Transport | Needs | Provide | From |
| --- | --- | --- | --- |
| [`Transport.http`](/reference/transport/http) | an `HttpClient` | `FetchHttpClient.layer` | `effect/http` |
| [`Transport.webSocket`](/reference/transport/web-socket) | a `WebSocketConstructor` | `Socket.layerWebSocketConstructorGlobal` | `effect/socket` |
| [`Transport.ipc`](/reference/transport/ipc) | a `Socket` | `NodeSocket.layerNet({ path })` | `@effect/platform-node` |
| [`Transport.eip1193`](/reference/transport/eip1193) | nothing | | |

The first two ship with `effect` and use the global `fetch` and `WebSocket`. IPC needs the
platform package:

```sh
npm install @effect/platform-node
```

`@effect/platform-node` also has an HTTP client built on undici (`NodeHttpClient.layerUndici`)
and a WebSocket constructor built on the `ws` package (`NodeWS.layerWebSocketConstructor`), for
when you want them instead of the globals.

## Verify the setup

```ts
import { Effect } from "effect";
import { Abi, Address } from "@ethect/core";

const ACCOUNT = Address.makeUnsafe("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045");

// `abi.encode(address)`, as an effect
console.log(await Effect.runPromise(Abi.encode(Abi.address, ACCOUNT)));
// 0x000000000000000000000000d8da6bf26964af9d7eed9e03e53415d37aa96045
```

This runs without a network. If it typechecks and prints the address as 32 bytes, continue
with the [quick start](/getting-started/quick-start).

## Entry points

The package has five entry points, one per part of the library.

| Import from | Holds | Documented under |
| --- | --- | --- |
| `@ethect/core` | contracts, calls, events, transactions and wallets, with `Transport`, `Eip1193`, the errors, `Address`, `Hex`, `Hash`, `Quantity` | Reference, from [`Abi`](/reference/abi) to [`Transport`](/reference/transport) |
| `@ethect/core/chains` | ten chains, each a constant: `mainnet`, `base`, `anvil`… | [Chain registry](/reference/chains) |
| `@ethect/core/ens` | `Ens` | [Ens](/reference/ens) |
| `@ethect/core/rpc` | the low-level layer: the eight namespaces, the wire types, `Method`, `Subscription` | [JSON-RPC](/rpc) |
| `@ethect/core/testing` | `AnvilNode`, `MockProvider`, `TestWallet`, `TestSigner` | [Testing](/reference/testing) |

```ts
import { Address, Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { type Block, Eth } from "@ethect/core/rpc";
import { AnvilNode, MockProvider } from "@ethect/core/testing";
```

- **Each module is a namespace.** `Eth.getBalance`, `Address.make`, `Transport.http`.
- **A chain is a constant.** `@ethect/core/chains` gathers no module: a program ships the
  chains it imports, and no other.
- **The root entry point holds the main APIs, and what every program uses.** The low-level
  calls have their own, `@ethect/core/rpc`.

### Module paths

Every module also has a path of its own, the entry point it belongs to followed by its name:
`@ethect/core/Address`, `@ethect/core/rpc/Eth`, `@ethect/core/rpc/Log`. TypeScript names a type
through that path in a declaration it emits, and you can import the module from it.

```ts
// balances.d.ts, emitted for `export const data = Erc20.balanceOf(user)`
export declare const data: import("@ethect/core/Fn").Data<bigint, never, "view", never>;
```

This is what lets a program that emits declarations, a library or a package of a monorepo
built with `composite`, export a call, a read or a contract from a file that imports neither
`Fn` nor `Transport`.

| Path | Modules |
| --- | --- |
| `@ethect/core/<Module>` | `Address`, `Hash`, `Hex`, `Quantity`, `Abi`, `Fn`, `Err`, `Ev`, `Revert`, `Contract`, `Erc20`, `Erc721`, `Erc1155`, `Erc4626`, `Call`, `Tx`, `Signer`, `Signing`, `Wallets`, `Connection`, `Block`, `Chain`, `Eip1193`, `Transport`, `AbiError`, `CodecError`, `RpcError`, `TransportError` |
| `@ethect/core/ens/<Module>` | `Ens` |
| `@ethect/core/rpc/<Module>` | `Method`, `Subscription`, the namespaces `Eth`, `Net`, `Web3`, `Txpool`, `Debug`, `Wallet`, `Anvil`, `Evm`, and the wire types: `BlockId`, `AccessList`, `Account`, `Authorization`, `Block`, `BlockAccessList`, `FeeHistory`, `Filter`, `Log`, `Proof`, `Receipt`, `Transaction`, `Withdrawal`, `BlockOverride`, `Simulate`, `StateOverride`, `TransactionRequest`, `CallFrame`, `Prestate`, `StructLog`, `Trace`, `Capabilities`, `ChainConfig`, `MineOptions`, `MinedBlock`, `NodeInfo`, `NodeMetadata`, `SyncStatus`, `TransactionPool`, `Calls`, `CallsStatus`, `Permission`, `PermissionGrant`, `SubAccount`, `WalletAsset`, `WalletCapabilities`, `WalletChain`, `WatchAsset` |
| `@ethect/core/testing/<Module>` | `AnvilNode`, `MockProvider`, `TestSigner`, `TestWallet` |

- **The examples of these docs import from the five entry points.** A path gives the same
  module: `import * as Abi from "@ethect/core/Abi"` is the `Abi` of `@ethect/core`.
- **With esbuild, import by path.** It is how a program bundled with esbuild ships only what
  it uses: see [Bundle size](#bundle-size).
- **No other path is exported.** `@ethect/core/Eth` does not resolve, and neither does a
  file of the package.

## Bundle size

A bundler that shakes namespace re-exports keeps the methods a program calls and drops the
rest, whatever the form of the import.

| What is bundled | Minified | Gzipped |
| --- | --- | --- |
| Effect alone: the same request written with `Schema` and `HttpClient` | 129.8 kB | 41.6 kB |
| ethect: `Address`, `Transport`, `mainnet` and one `Eth.getBalance` | 157.8 kB | 53.1 kB |

Each row is one program: a single `eth_getBalance` over HTTP with `FetchHttpClient`, bundled
for the browser and minified with rolldown 1.3.4, on `effect` 4.1.7.

Most of a bundle is Effect itself, which an application that already uses Effect pays once.
The chain and the
check of the node against it, `Transport.layer(mainnet.pipe(Transport.http(url)))`, are
3.4 kB, 1.3 kB gzipped. [`Transport.fallback`](/reference/transport/fallback) over two URLs
adds 14.0 kB, 4.9 kB gzipped.

What goes around a transport is asked for, and a program ships what it names:

| Around `Transport.http` | Minified | Gzipped |
| --- | --- | --- |
| a [`Transport.wrap`](/reference/transport/wrap) | 1.1 kB | 0.4 kB |
| [`Transport.measured`](/reference/transport/measured) | 6.3 kB | 2.2 kB |
| a [`Transport.wrapSubscriptions`](/reference/transport/wrap-subscriptions) | 11.2 kB | 3.9 kB |
| [`Transport.measuredSubscriptions`](/reference/transport/measured-subscriptions) | 15.5 kB | 5.3 kB |

The last two follow what a transport pushes, which a program over HTTP does not ship
otherwise: around `Transport.webSocket` they add 1.1 kB and 4.2 kB.

esbuild does not shake namespace re-exports: it keeps every definition of a namespace a
program takes from an entry point, `Transport` from `@ethect/core` as `Effect` from `effect`.
With esbuild 0.28.2, bundled from the built package with `--bundle --minify --format=esm
--platform=browser`, the same two programs are 403.8 kB and 256.9 kB minified. The modules of
the package take each module of Effect from its own path, so what is left is what the program
imports. With every module imported from its [own path](#module-paths), `import * as Eth from
"@ethect/core/rpc/Eth"` and `import * as Effect from "effect/Effect"`, the ethect program is
165.5 kB, 56.7 kB gzipped.

A program that only signs, a login or a permit, builds its signer with
[`Signing`](/reference/signing). A constructor of `Signer` provides the
[`Sender`](/reference/signer#the-services) as well, and the program then ships the nonces,
the gas, the fees and the submission that come with it.

| One `Signer.signMessage` with a local key | Minified | Gzipped |
| --- | --- | --- |
| `Signing.privateKey(key)` | 92.0 kB | 33.3 kB |
| `Signer.privateKey(key)` | 190.5 kB | 66.2 kB |

## Next steps

- [Quick start](/getting-started/quick-start): a read and a send against a local node.
- [Effect essentials](/guides/effect-essentials): what you need to know about Effect.
- [Transports](/guides/transports): choosing a transport, and providing it once.
