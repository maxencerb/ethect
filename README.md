<p align="center">
  <a href="https://ethect.dev">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/ethect-wordmark-dark.svg">
      <img alt="ethect" src=".github/assets/ethect-wordmark-light.svg" width="280">
    </picture>
  </a>
</p>

<p align="center">
  Ethereum, on <a href="https://effect.website">Effect</a>. A <a href="https://viem.sh">viem</a> alternative with a near zero-dependency state of mind.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@ethect/core"><img alt="npm version" src="https://img.shields.io/npm/v/@ethect/core/alpha?label=npm&color=794db6"></a>
  <a href="https://www.npmjs.com/package/@ethect/core"><img alt="npm downloads" src="https://img.shields.io/npm/dm/@ethect/core?color=794db6"></a>
  <a href="https://github.com/maxencerb/ethect/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/maxencerb/ethect/ci.yml?branch=main&label=CI"></a>
  <img alt="TypeScript types" src="https://img.shields.io/npm/types/@ethect/core?color=794db6">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/npm/l/@ethect/core?color=794db6"></a>
  <a href="https://ethect.dev"><img alt="Documentation" src="https://img.shields.io/badge/docs-ethect.dev-794db6"></a>
</p>

---

ethect reads and writes contracts, sends transactions, follows events and connects wallets. A
call is a value, a failure is a value with a tag, and reads issued together merge into one
request. The documentation is at [ethect.dev](https://ethect.dev).

## Install

```bash
npm install @ethect/core@alpha effect
```

## Example

Read a token balance, and send half of it.

```ts
import { Config, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Call, Erc20, Signer, Transport, Tx } from "@ethect/core";

const usdc = Erc20.at(Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"));
const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

const program = Effect.gen(function* () {
  // Two reads issued together leave as one multicall, at one block.
  const { symbol, balance } = yield* Call.all({
    symbol: usdc.symbol(),
    balance: usdc.balanceOf(yield* Signer.address),
  });
  // A write is plain data: `Tx.send` signs it, sends it and waits for its block.
  const receipt = yield* Tx.send(usdc.transfer(TO, balance / 2n));
  return `Sent ${balance / 2n} ${symbol} in block ${receipt.blockNumber}`;
}).pipe(
  // Nothing throws: a failure is a value with a tag, and the compiler knows each one.
  Effect.catchReason("TransportError", "Unreachable", () => Effect.succeed("The node is down")),
);

// A node and a key, both read from the environment as secrets.
const Mainnet = Layer.unwrap(
  Effect.gen(function* () {
    const url = yield* Config.Redacted("RPC_URL");
    const key = yield* Config.Redacted("PRIVATE_KEY");
    return Layer.merge(Signer.privateKey(key), Transport.http(url));
  }),
).pipe(Layer.provide(FetchHttpClient.layer));

console.log(await program.pipe(Effect.provide(Mainnet), Effect.runPromise));
```

The program says nothing of which node or which key: `Mainnet` decides that where it runs.
Swap it for a wallet in the browser, or for a local anvil in a test, and the program does not
change. The [quick start](https://ethect.dev/getting-started/quick-start/) goes step by step.

## Packages

| Package                                      | What it is                                                                                                                                      |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@ethect/core`](packages/core)              | The library: contracts, calls, transactions, events and wallets, on typed JSON-RPC methods and the HTTP, WebSocket, IPC and EIP-1193 transports |
| [`apps/docs`](apps/docs)                     | The documentation site. Its README says how pages are written and checked                                                                       |
| [`packages/type-tests`](packages/type-tests) | Fixtures that use the built package as an application does, checked under three type checkers                                                   |

## Development

This is a [Vite+](https://viteplus.dev) monorepo on bun workspaces. The tests start local
[anvil](https://getfoundry.sh) nodes, so Foundry must be installed.

```bash
vp install       # install dependencies
vp check         # format, lint and type check
vp run -r test   # every package's tests: anvil and recorded exchanges, never the network
vp run -r build  # build every package, then the documentation site
vp run ready     # all of the above, then the type checkers and the documentation's gates
vp run dev       # serve the documentation site
```

Two checks are run apart:

- **Three type checkers.** After a build, `vp run typecheck:checkers` checks the package, its
  tests and the fixtures of `packages/type-tests` under TypeScript 7, `bun check` and tsrs.
  Add a fixture there for a type that has to hold for a user on every checker.
- **A real node.** From `packages/core`, `ETHECT_RPC_URL=https://… vp run test:integration`
  makes about forty read-only calls to the node you name. Without the variable it is skipped.
  `ETHECT_WS_URL` adds a subscription, and `ETHECT_RPC_PAUSE=500` slows it for a rate-limited
  endpoint. An answer that does not decode is a defect: record it under
  `packages/core/test/fixtures/clients/`, so that the tests keep it fixed without the network.

## Continuous integration

[`ci.yml`](.github/workflows/ci.yml) runs what `vp run ready` runs on every pull request and
on every push to `main`, in three jobs side by side: the tests in two halves, against the anvil
they are written for, and the check, the build, the type checkers and the docs gates.

## Releasing

Versions and the changelog come from [changesets](https://github.com/changesets/changesets),
and [`release.yml`](.github/workflows/release.yml) publishes.

1. A pull request that changes what a user of `@ethect/core` gets adds a changeset:
   `vp run changeset`.
2. On `main`, the workflow opens or updates the pull request "chore(release): version
   packages", which holds the new version and the changelog.
3. Merging that pull request publishes: the checks of CI again, `bun pm pack`, `npm publish`
   of the tarball, then the tag and the GitHub release.

Publishing uses npm's trusted publishing, so no token is stored anywhere. It needs the trusted
publisher of `@ethect/core` to be set once on npmjs.com: the repository `maxencerb/ethect` and
the workflow `release.yml`. Nothing is published while the version is `0.0.0`.

The versions are alphas for now, such as `0.1.0-alpha.0`, published under the `alpha` tag of
npm: `.changeset/pre.json` holds that mode, and `vp exec changeset pre exit` ends it.

## License

[MIT](LICENSE)
