# Swap

A page that swaps tokens on Uniswap: the best price at each block, one prompt with a wallet that
batches, an approval and a signature with any other, ether in and out, a slippage and a deadline.

```sh
vp install
vp run dev
```

`dev` starts a local chain with its own tokens and pools, a wallet in the page that asks with
`window.confirm`, and the app. It needs [Foundry](https://getfoundry.sh). Add `?batch` to the
address for a wallet that takes several calls as one.

| Token     | To try                                                       |
| --------- | ------------------------------------------------------------ |
| ETH, WETH | wrapped and unwrapped one for one, and swapped with anything |
| USDC, DAI | an approval the first time, then a signature                 |
| USDT      | `approve` returns nothing, and has to go through zero        |
| TAX       | takes 1% of every transfer: refused before any prompt        |
| LONELY    | has no pool                                                  |

## The files

| File                                 | Holds                                                                               |
| ------------------------------------ | ----------------------------------------------------------------------------------- |
| [`src/quote.ts`](src/quote.ts)       | every path between two tokens, asked in one request, and the best one               |
| [`src/swap.ts`](src/swap.ts)         | the swap: approvals, the Permit2 signature, the router's commands, the wait         |
| [`src/messages.ts`](src/messages.ts) | each failure, in words for the user                                                 |
| [`src/ethect.tsx`](src/ethect.tsx)   | the node, the wallet, and the three hooks the components use                        |
| [`src/useSwap.ts`](src/useSwap.ts)   | the state of a swap, found again after a reload                                     |
| [`dev/`](dev)                        | the local chain and its wallet. Nothing of it is in the build                       |
| [`contracts/`](contracts)            | small contracts with the functions and errors of the real ones, for the local chain |

## On Ethereum

`vp build` makes a page for Ethereum, with Uniswap's contracts. Give it a node of yours, which
the page shows to anyone who reads it: `VITE_RPC_URL=https://… vp build`.

The contracts of `contracts/` are for the local chain. They are not audited: do not deploy them.

## Tests

```sh
vp test                                # a local chain, then the page in Chromium
MAINNET_RPC_URL=https://… vp test      # also the real Uniswap, on a fork of mainnet
```

The page is tested when Playwright has its browser: `vpx playwright install chromium`. After a
change in `contracts/`, `vp run contracts` compiles them again.
