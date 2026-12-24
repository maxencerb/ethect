# Examples

Eight apps to read, run, and copy to start your own. Each is a folder with its own README.

| App                                  | Is                                                   | Shows                                                                                     |
| ------------------------------------ | ---------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [`weth`](./weth)                     | Wrap and unwrap ether, with no framework             | the smallest setup, ether in a call, a balance that follows the chain                     |
| [`morpho-deposit`](./morpho-deposit) | Deposit in a Morpho vault, in React                  | a batch, or an approval and a deposit, a rate read from the chain, a reload in the middle |
| [`swap`](./swap)                     | Swap tokens on Uniswap, in React                     | twenty quotes in one request, a warning when the swap moves the price, a slippage         |
| [`sign-in`](./sign-in)               | Sign in with a wallet, in React, with its server     | one prompt or two, a session in a cookie, a key, a smart account and a Safe               |
| [`gasless`](./gasless)               | Deposit with a passkey, in React, with its server    | no wallet and no ether, the gas in USDC, a reload in the middle, a second device          |
| [`portfolio`](./portfolio)           | What accounts hold on three chains, on a server      | one call per chain, ENS names, node URLs that stay on the server, a chain that is away    |
| [`indexer`](./indexer)               | Events of several chains in SQLite, with an HTTP API | the past then each block, reorgs, a stop and a start again                                |
| [`keeper`](./keeper)                 | A bot that liquidates positions of a Morpho market   | many transactions at once, fees that are raised, a cancel, a budget, a crash              |

```sh
vp install
cd examples/weth && vp run dev
```

You need [Foundry](https://getfoundry.sh): the apps run on a local chain it starts. `vp run` hides
the variables of your shell from a script. The commands of the READMEs that take one do without it.

`vp install` builds the library, which the apps read from its `dist`. After a change of it, or a pull,
`vp run @ethect/core#build` builds it again. The script `dev` of an app does it for you.

From the root, `vp run examples` builds the library, then type checks and tests all of them.

## How they are written

- What is in `src/` runs as it is in an app of your own. The files that several apps have, such as
  `ethect.ts`, `node.ts` and `amounts.ts`, are copies: read one app, and you have all of it.
- A test says that the copies are the same: `devnet/test/copies.test.ts`.
- A line that works around something the library lacks starts with `Until`, and says what ends it.

| `Until`                                                         | In                                         | Ended by the branch       |
| --------------------------------------------------------------- | ------------------------------------------ | ------------------------- |
| `Transport.http` sends no trace headers                         | the `ethect.ts` of the pages               | `fix/http-in-a-page`      |
| `Transport.http` has a time limit                               | `node.ts`                                  | `feat/patient-transports` |
| the library writes amounts                                      | `amounts.ts`, `indexer/src/api.ts`         | `feat/values`             |
| `Erc20` reads the `approve` of USDT                             | `contracts.ts` of `swap`, `morpho-deposit` | `fix/first-steps`         |
| the library has a reason for a wallet without ether for the gas | `errors.ts`, `weth/src/main.ts`            | `feat/send-errors`        |
| a revert is read on the block it was mined in                   | `swap/src/swap.ts`                         | `fix/replay-block`        |
| the testing entry has a gas service a page can reach            | `gasless/dev`, `gasless/contracts`         | none yet                  |
| a service is asked what it takes in a token                     | `gasless/src/operation.ts`                 | none yet                  |
| `Passkey` finds one that it is not told of                      | `gasless/src/device.ts`                    | none yet                  |
| `UserOperation.send` gives what `Tx.wait` takes                 | `gasless/src/operation.ts`                 | none yet                  |
| `TestWallet` gives gas a margin                                 | `devnet/src/wallets.ts`                    | none yet                  |

## `devnet`

What runs the apps for development and tests. An app never imports it from `src/`.

| Import                            | Gives                                                                                        |
| --------------------------------- | -------------------------------------------------------------------------------------------- |
| `@ethect/examples-devnet/vite`    | `devnet()`: `vp dev` with a chain, its contracts, and two wallets in the page                |
| `@ethect/examples-devnet/browser` | `appTest(root)`: a `test` whose `app` is the page in Chromium, on a chain of its own         |
|                                   | `pageTest(root)`: the same without the chain and the wallets                                 |
| `@ethect/examples-devnet`         | `Devnet`: the contracts below on a chain. `Local`: an empty chain, several, or a fork        |
|                                   | `deploy`, `deployToken`, `Addresses`, and `eventually`, that waits for an answer to be right |

The contracts of `devnet/contracts` stand in for WETH, USDC, USDT and Morpho. They have the ABI of the
real ones and are put at their mainnet addresses, so an app has one set of addresses. Those that one
app needs are in its own `contracts/`. After a change of a source, in any of them:
`vpx examples/devnet/scripts/bytecode.ts`.
