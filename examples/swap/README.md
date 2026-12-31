# swap

Swap tokens on Uniswap: the best price at each block, a warning when the swap itself moves it, a
slippage, ether in and out. React, with no other library than ethect and Effect.

```sh
vp install
cd examples/swap && vp run dev
```

You need [Foundry](https://getfoundry.sh). `vp install` builds the library. `dev` builds it again
when it has changed, then starts a local chain with Uniswap's contracts in small, their pools, and
the page, with two test wallets that hold ether, USDC, USDT and DAI. Try a swap with both:

| The wallet, and the token     | The user signs                                          |
| ----------------------------- | ------------------------------------------------------- |
| pays in ether                 | the swap                                                |
| runs several calls as one     | one transaction: the approvals and the swap             |
| does not, and it is the first | an approval, a permission for the router, then the swap |
| does not, and it is not       | a permission for the router, then the swap              |

## What to look at

| File                                 | Shows                                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------- |
| [`src/quote.ts`](src/quote.ts)       | twenty paths between two tokens asked in one request, and the best one                |
| [`src/swap.ts`](src/swap.ts)         | what has to be signed, and what was received                                          |
| [`src/router.ts`](src/router.ts)     | the commands of Uniswap's router                                                      |
| [`src/market.ts`](src/market.ts)     | a price that follows what is typed and each block, and is never an old one            |
| [`src/pending.ts`](src/pending.ts)   | what a wallet is asked, kept from before it is asked to the block, and how it can end |
| [`src/activity.ts`](src/activity.ts) | what the page is doing, found again after a reload and in another tab                 |
| [`src/errors.ts`](src/errors.ts)     | each failure in words, down to the error of a pool inside that of the router          |

## What it leaves out

- When the page is closed before the wallet answers, the next visit asks the person to look at the
  activity of their wallet. Nothing new is signed until they have.
- The router is allowed the amount of the swap, for twenty minutes. That is a transaction each time.
- The first swap of a token lets Permit2 take any amount of it, for good. Permit2 gives nothing to
  anybody without a permission as the one above.
- The price is the one of the pools, at the last block. Nothing compares it with a price from
  elsewhere: the slippage counts from there.
- A swap has twenty minutes to be mined. Ether is not swapped for WETH: [`weth`](../weth) wraps it.
- Pools of Uniswap v3 only, one or two of them, with WETH in the middle. An amount is not split.
- The best price is the one that gives most tokens: what each path costs in gas is not counted.
- The tokens are those of `src/contracts.ts`. One that takes a fee on every transfer is refused.
- The contracts of `contracts/` are for the local chain. They are not audited: do not deploy them.

## On mainnet

```sh
MAINNET_RPC_URL=https://… vp dev       # the page, on a local fork of mainnet
VITE_RPC_URL=https://… vp build        # the page for mainnet, through your node
```

A fork reads each pool from your node, slot by slot: a pair with no direct pool, such as USDC and DAI,
takes minutes there. On mainnet itself it takes less than a second.

A URL given to the build is in the page: anyone can read it. Restrict its key to your site.

## Tests

```sh
vp test                                # what a person does, in a headless Chromium
MAINNET_RPC_URL=https://… vp test      # the same, against the real contracts, on a fork
```

Chromium is installed once: `bunx playwright install chromium`.
