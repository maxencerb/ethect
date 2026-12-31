<p align="center">
  <a href="https://ethect.dev">
    <img alt="ethect — Ethereum, on Effect." src=".github/assets/banner.svg" width="100%">
  </a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@ethect/core"><img alt="npm version" src="https://img.shields.io/npm/v/@ethect/core/alpha?label=npm&color=794db6"></a>
  <a href="https://www.npmjs.com/package/@ethect/core"><img alt="npm downloads" src="https://img.shields.io/npm/dm/@ethect/core?color=794db6"></a>
  <a href="https://github.com/maxencerb/ethect/actions/workflows/release.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/maxencerb/ethect/release.yml?branch=main&label=CI"></a>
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

It names no node and no key. A contract at an address gives its reads as effects and its writes
as data. The two reads leave as one multicall, at one block. A wallet that batches asks once for
both writes. With one that does not, the approval can be mined and the deposit fail: `batch: "atomic"`
asks for both or neither.

```ts
import { Effect } from "effect";
import { Address, Call, Erc20, Erc4626, Signer, Tx } from "@ethect/core";

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const VAULT = Address.makeUnsafe("0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB");

const usdc = Erc20(USDC);
const vault = Erc4626(VAULT);

const depositAll = Effect.gen(function* () {
  const me = yield* Signer.address;

  const { assets, room } = yield* Call.all({
    assets: usdc.balanceOf(me),
    room: vault.maxDeposit(me),
  });
  const amount = assets < room ? assets : room;

  return yield* Tx.send([usdc.approve(VAULT, amount), vault.deposit(amount, me)]);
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

`Transport.http(url)` is your node. With no URL, `Transport.http()` asks the one that the chain
names: a public one for `mainnet`, which takes few requests and is for trying something.

```ts
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { base, mainnet } from "@ethect/core/chains";

const Mainnet = Transport.layer(mainnet.pipe(Transport.http())).pipe(
  Layer.provide(FetchHttpClient.layer),
);

const Private = Transport.layer(mainnet.pipe(Transport.http("https://eth.example"))).pipe(
  Layer.provide(FetchHttpClient.layer),
);

const Resilient = Transport.layer(
  mainnet.pipe(Transport.fallback([Transport.http("https://eth.example"), Transport.http()])),
).pipe(Layer.provide(FetchHttpClient.layer));

const Multichain = Transport.chains([
  mainnet.pipe(Transport.http("https://eth.example")),
  base.pipe(Transport.http("https://base.example")),
]).pipe(Layer.provide(FetchHttpClient.layer));
const onBase = Call.blockNumber.pipe(Transport.on(base));
```

### Traces and metrics

One wrap gives a span per request, and counts and durations by method, chain and host. The URL
and the params are never written.

```ts
const Measured = Transport.layer(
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

### Sign with a key

**Running this approves and deposits real USDC on Ethereum, up to your whole balance.**
The key comes from the environment as a `Redacted`.

```ts
const Key = Signer.privateKeyConfig(Config.Redacted("PRIVATE_KEY"));
const Script = Layer.merge(Mainnet, Key);

const outcome = await deposit.pipe(Effect.provide(Script), Effect.runPromise);
```

To batch the calls with a key, use `Batching` in place of `Key` above. This lets your account run a
contract you choose ([EIP-7702](https://eips.ethereum.org/EIPS/eip-7702)). Use `batch: "atomic"` on
`Tx.send` to require one transaction.

```ts
const Batching = Key.pipe(Delegation.batching(Delegation.simple7702));
```

### Connect a wallet

The injected provider in one line, or every installed wallet as it announces itself
([EIP-6963](https://eips.ethereum.org/EIPS/eip-6963)), with its name and icon, and the one the
user picks. The program is the same.

```ts
const Injected = Layer.merge(Mainnet, Signer.wallet(window.ethereum));

const Browser = Layer.merge(Connection.page({ wallets: Wallets.browser }), Mainnet);
const runtime = ManagedRuntime.make(Browser);

runtime.runFork(
  Wallets.changes.pipe(Stream.runForEach((wallets) => Effect.sync(() => render(wallets)))),
);
const onPick = (wallet: Wallets.Wallet) => runtime.runPromise(Connection.connect(wallet));
const onDeposit = () => runtime.runPromise(deposit);
```

A phone, a passkey and the Safe around the page are in the same list. Put this in the place of
`Wallets.browser`, with [the layer of each](https://ethect.dev/guides/wallet-selection/#variations)
below it:

```ts
import { CoinbaseWallet } from "@ethect/core/coinbase";
import { SafeApp } from "@ethect/core/safe";
import { WalletConnect } from "@ethect/walletconnect";

const Phone = WalletConnect.wallets;
const Passkey = CoinbaseWallet.wallets;
const Every = Wallets.all([SafeApp.wallets, Wallets.browser, Passkey, Phone]);
```

The list is yours to draw. Or take [`@ethect/ui`](packages/ui), which has it ready: `<ethect-wallet>` is a wallet
button for any page, over the same wallets.

### Test against anvil

A fork of mainnet for the test, and a wallet that says no. The fork answers as chain 1, and what is
read of it is kept apart from mainnet.

```ts
import { AnvilNode, TestWallet } from "@ethect/core/testing";

const Fork = AnvilNode.http(mainnet).pipe(
  Layer.provideMerge(
    AnvilNode.layer({ args: ["--fork-url", "https://ethereum-rpc.publicnode.com"] }),
  ),
  Layer.provide(NodeServices.layer),
);

layer(Fork)("deposit", (it) =>
  it.effect("is cancelled when the user refuses", () =>
    Effect.gen(function* () {
      const [alice] = yield* Eth.accounts();
      const wallet = yield* TestWallet.make({
        accounts: [alice!],
        permitted: true, // the page was connected before: the user refuses the deposit
        approve: () => Effect.succeed(false),
      });
      const outcome = yield* deposit.pipe(Effect.provide(Signer.wallet(wallet.provider)));
      assert.strictEqual(outcome, "cancelled");
    }),
  ),
);
```

The [quick start](https://ethect.dev/getting-started/quick-start/) goes step by step, and
[ethect.dev](https://ethect.dev) has a guide for each of these.

## Examples

Fourteen [apps](examples) to run on a local chain, and to copy to start your own:

- [`weth`](examples/weth): wrap ether, in a page with no framework
- [`pay`](examples/pay): pay somebody in USDC, in a page made with `effect/ui`
- [`morpho-deposit`](examples/morpho-deposit): deposit in a vault of Morpho, in React
- [`swap`](examples/swap): swap tokens on Uniswap, in React
- [`connect`](examples/connect): connect every kind of wallet with one button, in React
- [`bridge`](examples/bridge): move ether and tokens to an L2 and back, in React
- [`sign-in`](examples/sign-in): sign in with a wallet, with its server
- [`treasury`](examples/treasury): pay a list of people from a Safe, in React
- [`gasless`](examples/gasless): deposit with a passkey, no wallet and no ether, in React with its server
- [`wallet`](examples/wallet): a wallet that apps connect to over WalletConnect, in React
- [`portfolio`](examples/portfolio): what accounts hold on three chains, rendered on a server
- [`indexer`](examples/indexer): events of several chains in SQLite, with an HTTP API
- [`keeper`](examples/keeper): a bot that liquidates positions of a Morpho market
- [`script`](examples/script): a payroll paid from the terminal, in one transaction

`weth`, `pay`, `morpho-deposit`, `swap`, `connect` and `bridge` have the wallet button of [`@ethect/ui`](packages/ui).
[connect.ethect.dev](https://connect.ethect.dev) is that button online, with every kind of wallet. Its source is
in [`apps/app`](apps/app).

## Packages

| Package                                            | What it is                                                                                                                                      |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@ethect/core`](packages/core)                    | The library: contracts, calls, transactions, events and wallets, on typed JSON-RPC methods and the HTTP, WebSocket, IPC and EIP-1193 transports |
| [`@ethect/walletconnect`](packages/walletconnect)  | WalletConnect, with no SDK: the wallet of a phone for `@ethect/core`, with a code to scan, and a wallet that WalletConnect apps can connect to  |
| [`@ethect/ui`](packages/ui)                        | A wallet button for any page, a web component on `@ethect/core`: pick a wallet, see the account, switch network. No configuration of its own    |
| [`apps/docs`](apps/docs)                           | The documentation site. Its README says how pages are written and checked                                                                       |
| [`apps/app`](apps/app)                             | The page at [connect.ethect.dev](https://connect.ethect.dev): one button for every kind of wallet, made with `effect/ui` and drawn on a server  |
| [`examples`](examples)                             | The apps above, and the local chain they run on                                                                                                 |
| [`packages/type-tests`](packages/type-tests)       | Fixtures that use the built packages as an application does, checked under three type checkers                                                  |
| [`packages/runtime-tests`](packages/runtime-tests) | One program that uses the packed core, run on Node, Bun, Deno and Cloudflare Workers                                                            |

## Development

This is a [Vite+](https://viteplus.dev) monorepo on bun workspaces. The tests start local
[anvil](https://getfoundry.sh) nodes, so Foundry must be installed.

```bash
vp install                            # install dependencies
vp check                              # format, lint and type check
vp run --filter './packages/*' test   # the packages' tests: anvil and recorded exchanges, never the network
vp run test:night                     # nightly tests of core and walletconnect
vp run api                            # write what each package exports, when a change of the API is wanted
vp run -r build                       # build every package, then the documentation site
vp run ready                          # code and API checks, package tests and documentation checks
vp run examples                       # the example apps, the wallet button and the live page, in a browser
vp run examples:night                 # the example tests with their nightly cases
vp run dev                            # serve the documentation site
```

[`packages/core/test/README.md`](packages/core/test/README.md) says how to add a test, and what answers it: a mock or a node.

`packages/<name>/api.d.ts` lists what a package exports, with its types. When `vp run check:api` fails, the API changed:
run `vp run api`, read the diff, and commit it. After a conflict in one of these files, run it too.

You can also run these checks individually.

- **Three type checkers.** After a build, `vp run typecheck:checkers` checks the package, its
  tests and the fixtures of `packages/type-tests` under TypeScript 7, `bun check` and tsrs.
  Add a fixture there for a type that has to hold for a user on every checker.
- **Other runtimes.** `vp run test:runtimes` packs the core, installs it in a folder outside the repository, and runs
  one program on Node, Bun, Deno and Cloudflare Workers. It takes Deno from npm, and runs every night.
- **A real node.** From `packages/core`, `ETHECT_RPC_URL=https://… vp run test:integration`
  makes about forty read-only calls to the node you name. Without the variable it is skipped.
  `ETHECT_WS_URL` adds a subscription, and `ETHECT_RPC_PAUSE=500` slows it for a rate-limited
  endpoint. An answer that does not decode is a defect: record it under
  `packages/core/test/fixtures/clients/`, so that the tests keep it fixed without the network.

## Continuous integration

[`checks.yml`](.github/workflows/checks.yml) has every check, in jobs that run side by side. Together
they run what `vp run ready` and `vp run examples` run. The apps need Chromium:
`bunx playwright install chromium`.

| When                       | Workflow                                       | What it does                                                                                                                   |
| -------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| A pull request             | [`ci.yml`](.github/workflows/ci.yml)           | The checks. A task whose files did not change is replayed from an earlier run                                                  |
| A push to `main`           | [`release.yml`](.github/workflows/release.yml) | The checks, all of them run, then the version pull request or the publish                                                      |
| Every night, or when asked | [`night.yml`](.github/workflows/night.yml)     | The checks, the real wallets, the other runtimes, the newest Effect and the oldest. An issue is opened for each job that fails |

## Releasing

Versions and the changelog come from [changesets](https://github.com/changesets/changesets),
and [`release.yml`](.github/workflows/release.yml) publishes.

1. A pull request that changes what a user of a package gets adds a changeset:
   `vp run changeset`.
2. On `main`, the workflow opens or updates the pull request "chore(release): version
   packages", which holds the new version and the changelog.
3. Merging that pull request publishes each package whose version is new, the core first: once
   every check has passed, a build of its own, `bun pm pack`, `npm publish` of the tarball, then the
   tag and the GitHub release.

Publishing uses npm's trusted publishing, so no token is stored anywhere. It needs the trusted
publisher of each package to be set once on npmjs.com: the repository `maxencerb/ethect` and
the workflow `release.yml`. npm takes one for a package it already has, so the first version of a
package is published by hand. Nothing is published while a version is `0.0.0`.

The versions are alphas for now, such as `0.1.0-alpha.0`, published under the `alpha` tag of
npm: `.changeset/pre.json` holds that mode, and `vp exec changeset pre exit` ends it.

## License

[MIT](LICENSE)
