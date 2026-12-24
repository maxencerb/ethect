# Wallet tests

The wallet surface of `@ethect/core`, run against the code of real wallets: discovery, connection,
chains, signatures, transactions, EIP-5792 batches, and a wallet that locks.

Nothing here is published, and `vp run -r test` does not run it.

The same scenarios run twice: in Node, on `TestWallet` and on the code the wallets publish, in about
a minute, and in a browser, on the extensions.

## In Node

```sh
vp run @ethect/wallet-tests#test:node
```

- `imitations.test.ts` runs each profile of `TestWallet`, and holds it to what the extension did.
  What it does another way is declared in `src/node/imitations.ts`, with the reason.
- `handlers.test.ts` runs the packages MetaMask and Rainbow answer requests with, in the versions
  `handlers/package.json` lists. They may be ahead of the extensions, and say what is coming. Accounts,
  permissions, chains and prompts are not in those packages: a `TestWallet` does that part.
- `page.test.ts` holds the documentation page to `results/`.

It needs `anvil`, and `npm` the first time: the packages are installed outside the repository, built
into one file, and only that file is kept. To change a version, edit `handlers/package.json`, then:

```sh
npm install --package-lock-only --ignore-scripts --prefix packages/wallet-tests/handlers
```

A page that finds the wallet and a wallet that locks need a browser: those scenarios are not run here.

## The extensions

```sh
vp run @ethect/wallet-tests#test:extensions
```

Each test is a scenario on one wallet. It has a Chromium with the wallet in it, three anvils
(Base, Ethereum, and a chain no wallet knows), and a page that uses ethect. A script clicks in the
windows of the wallet.

It needs `anvil`, `openssl`, `unzip`, and the Chromium of Playwright:

```sh
vp exec playwright install chromium
```

The archive of each wallet is downloaded from its release the first time, and must have the SHA-256
pinned beside it. It is kept in `~/.cache/ethect-wallet-tests` (or `WALLET_TESTS_CACHE`), with a
browser profile where the wallet is set up. None of it is ever committed.

Once it runs, nothing a wallet asks leaves the machine: every host name leads to one local server.
The nodes of the wallet are answered by the anvils, and the few servers it cannot do without by its
driver. Everything else is a 404.

When a test fails, `artifacts/<wallet>/<scenario>/` has the trace (`vp exec playwright show-trace`), a
picture of each page, what the page logged, and each request a wallet made. Set
`WALLET_TESTS_KEEP=1` to have them when it passes too.

## What is expected

`src/suite/scenarios.ts` has the scenarios, written once against ethect's API. Each gives facts.
`src/suite/expected.ts` has the facts of a wallet that does what its standards write. A wallet that
does something else says so in its driver, with the reason.

`results/` has what each wallet was seen to do. The tests write these files, and the documentation
page is made from them. After a wallet or a scenario changed, write them again, then the page:

```sh
vp run @ethect/wallet-tests#test:extensions -- -u
vp run @ethect/wallet-tests#test:node -- -u
```

## A new version of a wallet

Change its `release` in `src/extension/wallets/`: the version, the address of the archive, and its
SHA-256. Then run its tests with `-u`, and read what changed in `results/`.
