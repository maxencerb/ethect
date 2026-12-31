# Wallet tests

The wallet surface of `@ethect/core`, run against the code of real wallets: discovery, connection,
chains, signatures, transactions, EIP-5792 batches, and a wallet that locks.

Nothing here is published, and `vp run -r test` does not run it.

The same scenarios run in two places. Install the repository first (`vp install`), and
[Foundry](https://getfoundry.sh) for `anvil`: CI has the version in `.github/actions/foundry`.

|                                   | Runs on                                                 | Takes                     | Downloads, the first time      |
| --------------------------------- | ------------------------------------------------------- | ------------------------- | ------------------------------ |
| [In Node](#in-node)               | `TestWallet`, and the code MetaMask and Rainbow publish | half a minute to two      | 29 MB of npm packages          |
| [The extensions](#the-extensions) | MetaMask, Rabby, Rainbow and Ambire, in Chromium        | under a minute per wallet | 94 MB of wallets, and Chromium |

What is downloaded is kept outside the repository, in `~/.cache/ethect-wallet-tests` (or
`WALLET_TESTS_CACHE`): about 600 MB once the four wallets are unpacked and set up. Delete the folder
to start again.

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

Four scenarios need a browser, and only the extensions give their facts: how the page finds the
wallet, the wallet locked while the page is open, locked when it is loaded again, and a window that
is left open. No profile is held to them.

## The extensions

```sh
cd packages/wallet-tests
vp exec playwright install chromium --no-shell   # once
vp test run test/extensions/rabby.test.ts        # one wallet
vp test run test/extensions/rabby.test.ts -t "locks"   # one scenario, by its title
vp run test:extensions                           # the four, one after the other
```

Each test is a scenario on one wallet. It has a Chromium with the wallet in it, three anvils
(Base, Ethereum, and a chain no wallet knows), and a page that uses ethect. A script clicks in the
windows of the wallet.

It needs `anvil`, `openssl`, `unzip`, and the Chromium of Playwright, about 380 MB on disk.

The archive of each wallet is downloaded from its release the first time, and must then have the
SHA-256 pinned beside it. It is kept with a browser profile where the wallet is set up. The code of the
contracts the wallets use is read once from a public node of Base. None of it is ever committed.

Once it runs, nothing a wallet asks leaves the machine: every address leads to one local server, or
nowhere, and `network.test.ts` tries the ways out.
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
page is made from them. After a wallet or a scenario changed, write them again, then the page. In
`packages/wallet-tests`:

```sh
vp test run test/extensions --no-file-parallelism -u
vp test run test/node/page.test.ts -u
```

## A new version of a wallet

Every night, `scripts/latest.ts` says in the summary of the run which wallet has one.

For Rabby, in `packages/wallet-tests`:

1. In `src/extension/wallets/rabby.ts`, change `release`: the version, the address of the archive,
   and its SHA-256 (`shasum -a 256 <archive>`).
   Rainbow puts no archive on GitHub: its file is the one of the Chrome Web Store, and
   [the store says where it is](https://clients2.google.com/service/update2/crx?response=updatecheck&prodversion=140.0.0.0&acceptformat=crx3&x=id%3Dopfgelmcmbiajamepnmloijbpoleiama%26uc),
   in `codebase`, with its version and its SHA-256.
2. Run `vp test run test/extensions/rabby.test.ts`. A scenario that fails is one of two things. A
   button has moved: correct `hands` or `setUp` in the same file. Or the wallet does something
   else: write it in `differs`, with the reason.
3. When every scenario passes, run it again with `-u`: it writes `results/rabby.json`. While one
   fails, `-u` writes nothing.
4. Run `vp test run test/node/page.test.ts -u`: it writes the documentation page. Then
   `vp run test:node` says where the profile of `TestWallet` is no longer what the wallet does. That one is in
   `packages/core/src/testing/profiles.ts`, and the file of the wallet in `quirks/`.
