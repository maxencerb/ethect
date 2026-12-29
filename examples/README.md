# Examples

Fourteen apps to read, run, and copy to start your own. Each is a folder with its own README.

| App                                  | Is                                                   | Shows                                                                                     |
| ------------------------------------ | ---------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [`weth`](./weth)                     | Wrap and unwrap ether, with no framework             | the smallest setup, the wallet button as a tag, a balance that follows the chain          |
| [`pay`](./pay)                       | Pay somebody in USDC, with `effect/ui`               | a page that is a layer, the wallet button as a component, a form, tests with no browser   |
| [`morpho-deposit`](./morpho-deposit) | Deposit in a Morpho vault, in React                  | a batch, or an approval and a deposit, a rate read from the chain, a reload in the middle |
| [`swap`](./swap)                     | Swap tokens on Uniswap, in React                     | twenty quotes in one request, a warning when the swap moves the price, a slippage         |
| [`connect`](./connect)               | Connect every kind of wallet, in React               | extensions, a phone, a passkey and the app around the page, all behind one tag            |
| [`bridge`](./bridge)                 | Ether and tokens to Base and back, in React          | two chains, a button that switches, three transactions in a week, a transfer found again  |
| [`sign-in`](./sign-in)               | Sign in with a wallet, in React, with its server     | one prompt or two, a session in a cookie, a key, a smart account and a Safe               |
| [`treasury`](./treasury)             | Pay a list of people from a Safe, in React           | an app inside Safe{Wallet}, who still has to sign, runs every owner sees with no server   |
| [`gasless`](./gasless)               | Deposit with a passkey, in React, with its server    | no wallet and no ether, the gas in USDC, a reload in the middle, a second device          |
| [`wallet`](./wallet)                 | A wallet that apps connect to, in React              | a key under a password, what an app asks in words, a relay of your own, a restart         |
| [`portfolio`](./portfolio)           | What accounts hold on three chains, on a server      | one call per chain, ENS names, node URLs that stay on the server, a chain that is away    |
| [`indexer`](./indexer)               | Events of several chains in SQLite, with an HTTP API | the past then each block, reorgs, a stop and a start again                                |
| [`keeper`](./keeper)                 | A bot that liquidates positions of a Morpho market   | many transactions at once, fees that are raised, a cancel, a budget, a crash              |
| [`script`](./script)                 | A payroll paid from the terminal, in one transaction | a key file and its password, a dry run, a batch from a key, a run cut in the middle       |

`weth`, `pay`, `connect` and `bridge` have the wallet button of [`@ethect/ui`](../packages/ui). `swap`,
`morpho-deposit`, `sign-in` and `treasury` draw a list of wallets of their own.

[connect.ethect.dev](https://connect.ethect.dev) is the button online, with every kind of wallet. Its source is
in [`apps/app`](../apps/app).

```sh
vp install
cd examples/weth && vp run dev
```

You need [Foundry](https://getfoundry.sh): the apps run on a local chain it starts. `vp run` hides
the variables of your shell from a script. The commands of the READMEs that take one do without it.

`vp install` builds the packages, which the apps read from their `dist`. After a change of one, or a
pull, `vp run build:packages` builds them again. The script `dev` of an app does it for you.

## Tests

From the root, `vp run examples` builds the library, then type checks and tests all the apps.

In an app, `vp test` runs its main path and the failures that matter most. The rest runs at night: it
is in blocks that start with `describe.runIf(process.env["NIGHT"])`. `NIGHT=1 vp test` runs it all, and
from the root `vp run examples:night` does so for every app.

A page is tested as `vp build` makes it, in Chromium, on a chain of its own. Where an app waits for ten
seconds, its test calls `app.faster(5)` and waits for two.

## How they are written

- What is in `src/` runs as it is in an app of your own. The files that several apps have, such as
  `hooks.ts` and `pending.ts`, are copies: read one app, and you have all of it.
- A test says that the copies are the same: `devnet/test/copies.test.ts`.
- A line that works around something the library lacks starts with `Until`, and says what ends it.

## `devnet`

What runs the apps for development and tests. An app never imports it from `src/`.

| Import                            | Gives                                                                                                               |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `@ethect/examples-devnet/vite`    | `devnet()`: `vp dev` with a chain, its contracts, and two wallets in the page                                       |
| `@ethect/examples-devnet/browser` | `appTest(root)`: a `test` whose `app` is the page in Chromium, on a chain of its own                                |
|                                   | `pageTest(root)`: the same without the chain and the wallets                                                        |
|                                   | `serve(config)`: the address of one more app, built and served                                                      |
|                                   | `app.faster(5)`: from now on, time goes five times faster in the page                                               |
| `@ethect/examples-devnet`         | `Devnet`: the contracts below on a chain. `Local`: an empty chain, several, or a fork                               |
|                                   | `deploy`, `deployToken`, `deployNames` for ENS, `Addresses`, and `eventually`, that waits for an answer to be right |

`@ethect/examples-devnet/stand-ins` has the wallets that are not in the browser: a phone, a passkey in
its window, and a Safe around the page. `standInsTest(root)` is `appTest` with them, and `standIns()`,
of `stand-ins/vite`, adds them to `vp dev`.

The contracts of `devnet/contracts` stand in for WETH, USDC, USDT and Morpho. They have the ABI of the
real ones and are put at their mainnet addresses, so an app has one set of addresses. Those that one
app needs are in its own `contracts/`. After a change of a source, in any of them:
`vpx examples/devnet/scripts/bytecode.ts`.
