# weth

Wrap ether, unwrap it, and see both balances follow the chain. The smallest app: one page, in
TypeScript, with no framework.

```sh
vp install
cd examples/weth && vp run dev
```

You need [Foundry](https://getfoundry.sh). `vp install` builds the library. `dev` builds it again
when it has changed, then starts a local chain with WETH on it and the page, with two test wallets
that hold 10,000 ether each. Nothing you do there leaves your machine.

## What to look at

| File                               | Shows                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------- |
| [`src/ethect.ts`](src/ethect.ts)   | the whole setup: a chain and its node, the wallets, the signer                              |
| [`src/weth.ts`](src/weth.ts)       | a contract from two signatures, balances at each block, a transaction followed to its block |
| [`src/main.ts`](src/main.ts)       | the page: a list of wallets, a form, and each failure in words                              |
| [`src/amounts.ts`](src/amounts.ts) | wei to text, and what a person typed to wei                                                 |

## What it leaves out

- A transaction is forgotten when the page is loaded again: look at your wallet's activity then. [`morpho-deposit`](../morpho-deposit)
  finds it again.
- Only the first account of a wallet is used.

## On mainnet

```sh
MAINNET_RPC_URL=https://… vp dev       # the page, on a local fork of mainnet
VITE_RPC_URL=https://… vp build        # the page for mainnet, through your node
```

A URL given to the build is in the page: anyone can read it. Restrict its key to your site.

## Tests

```sh
vp test                                # what a person does, in a headless Chromium
MAINNET_RPC_URL=https://… vp test      # the same, against the real contracts, on a fork
```

Chromium is installed once: `bunx playwright install chromium`.
