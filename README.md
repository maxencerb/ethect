<p align="center">
  <a href="https://ethect.dev">
    <img alt="ethect: Ethereum, on Effect" src=".github/assets/banner.svg" width="100%">
  </a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@ethect/core"><img alt="npm version" src="https://img.shields.io/npm/v/@ethect/core/alpha?label=npm&color=794db6"></a>
  <a href="https://www.npmjs.com/package/@ethect/core"><img alt="npm downloads" src="https://img.shields.io/npm/dm/@ethect/core?color=794db6"></a>
  <a href="https://github.com/maxencerb/ethect/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/maxencerb/ethect/ci.yml?branch=main&label=CI"></a>
  <img alt="TypeScript types" src="https://img.shields.io/npm/types/@ethect/core?color=794db6">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/npm/l/@ethect/core?color=794db6"></a>
  <a href="https://ethect.dev"><img alt="Documentation" src="https://img.shields.io/badge/docs-ethect.dev-794db6"></a>
</p>

<p align="center">
  A <a href="https://viem.sh">viem</a> alternative built on <a href="https://effect.website">Effect</a>, with a near zero-dependency state of mind.<br>
  Contracts, calls, transactions, events and wallets, with every failure in the type.
</p>

## Install

```bash
npm install @ethect/core@alpha effect
```

## A tour

### Write the program

It names no node and no key. Two reads leave as one multicall, at one block. Two writes are one
prompt on a wallet that batches.

```ts
import { Effect } from "effect";
import { Address, Call, Erc20, Erc4626, Signer, Tx } from "@ethect/core";

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const VAULT = Address.makeUnsafe("0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB");

const depositAll = Effect.gen(function* () {
  const me = yield* Signer.address;

  const { assets, room } = yield* Call.all({
    assets: Erc20.at(USDC).balanceOf(me),
    room: Erc4626.at(VAULT).maxDeposit(me),
  });
  const amount = assets < room ? assets : room;

  return yield* Tx.send([
    Erc20.at(USDC).approve(VAULT, amount),
    Erc4626.at(VAULT).deposit(amount, me),
  ]);
});
```

### Handle what can fail

Nothing throws. Each failure is in the type and caught by its tag, and a tag that cannot happen
does not compile.

```ts
const deposit = depositAll.pipe(
  Effect.as("deposited"),
  Effect.catchTag("SignerRejected", () => Effect.succeed("cancelled")),
  Effect.catchReason("TransportError", "Unreachable", () => Effect.succeed("offline")),
);
```

### Pick a node

A chain is plain data from `@ethect/core/chains`. Pipe it into a transport, or into several.

```ts
import { mainnet } from "@ethect/core/chains";

const Mainnet = Transport.layer(
  mainnet.pipe(
    Transport.fallback([
      Transport.http("https://eth.example"),
      Transport.http("https://ethereum-rpc.publicnode.com"),
    ]),
  ),
).pipe(Layer.provide(FetchHttpClient.layer));
```

### Many chains at once

```ts
const Chains = Transport.chains([mainnet.pipe(Transport.http("https://eth.example")), base]);

const heights = Effect.all({
  mainnet: Call.blockNumber.pipe(Transport.on(mainnet)),
  base: Call.blockNumber.pipe(Transport.on(base)),
});
```

### Traces and metrics

One wrap gives a span per request, and counts and durations by method, chain and host. The URL
and the params are never written.

```ts
const Mainnet = Transport.layer(
  mainnet.pipe(Transport.http("https://eth.example"), Transport.measured),
);

const Telemetry = Otlp.layerJson({
  baseUrl: "http://localhost:4318",
  resource: { serviceName: "app" },
});
```

### Wrap the transport

Your own middleware sees every request: a limit, a cache, a log, in a few lines.

```ts
const limited = Transport.wrap({
  init: () => Semaphore.make(8),
  request: (request, next, { model: permits }) => permits.withPermits(1)(next(request)),
});

mainnet.pipe(Transport.http("https://eth.example"), limited, Transport.measured);
```

### Sign with a key, or with a wallet

The program does not change. Only the layer it runs with does.

```ts
const Script = Layer.merge(Mainnet, Signer.privateKey(Redacted.make(process.env.PRIVATE_KEY!)));
const Browser = Layer.merge(Mainnet, Signer.wallet(window.ethereum));

const outcome = await deposit.pipe(Effect.provide(Script), Effect.runPromise);
```

### Test against anvil

A fork of mainnet for the test, and a wallet that says no.

```ts
import { AnvilNode, TestWallet } from "@ethect/core/testing";

const Fork = Layer.unwrap(
  Effect.map(AnvilNode.AnvilNode, (node) =>
    Transport.layer(mainnet.pipe(Transport.http(node.httpUrl))),
  ),
).pipe(
  Layer.provideMerge(
    AnvilNode.layer({ args: ["--fork-url", "https://ethereum-rpc.publicnode.com"] }),
  ),
  Layer.provide([NodeServices.layer, FetchHttpClient.layer]),
);

layer(Fork)("deposit", (it) =>
  it.effect("is cancelled when the user refuses", () =>
    Effect.gen(function* () {
      const [alice] = yield* Eth.accounts();
      const wallet = yield* TestWallet.make({ accounts: [alice!], approve: () => false });
      const outcome = yield* deposit.pipe(Effect.provide(Signer.wallet(wallet.provider)));
      assert.strictEqual(outcome, "cancelled");
    }),
  ),
);
```

The [quick start](https://ethect.dev/getting-started/quick-start/) goes step by step, and
[ethect.dev](https://ethect.dev) has a guide for each of these.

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
