# morpho-deposit

Three Morpho vaults, their yearly rate, and what you have in each. Deposit and withdraw, in one
signature when your wallet can. React, with no other library than ethect and Effect.

```sh
vp install
cd examples/morpho-deposit && vp run dev
```

You need [Foundry](https://getfoundry.sh). `vp install` builds the library. `dev` builds it again
when it has changed, then starts a local chain with three vaults and the page, with two test wallets
that hold 10,000 USDC and 10,000 USDT each. Try a deposit with both:

| The wallet                      | The user signs                       |
| ------------------------------- | ------------------------------------ |
| runs several calls as one       | one transaction: approve and deposit |
| does not                        | an approval, then the deposit        |
| any, with enough allowance left | the deposit                          |

## What to look at

| File                                 | Shows                                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------- |
| [`src/deposit.ts`](src/deposit.ts)   | the signatures of a deposit and of a withdrawal                                       |
| [`src/pending.ts`](src/pending.ts)   | what a wallet is asked, kept from before it is asked to the block, and how it can end |
| [`src/activity.ts`](src/activity.ts) | what the page is doing, found again after a reload and in another tab                 |
| [`src/vaults.ts`](src/vaults.ts)     | a rate worked out from the chain, and every vault read in one request                 |
| [`src/ethect.ts`](src/ethect.ts)     | the setup: the chain, the wallets, the connection                                     |
| [`src/errors.ts`](src/errors.ts)     | each failure, in words                                                                |

The rate is what borrowers pay in each market of a vault, times the share that is borrowed,
compounded over a year, less the fee of the vault.

## What it leaves out

- `deposit` of a vault takes no least number of shares. The vaults here are large, so what a deposit
  gives cannot be moved much. For a small or a new one, go through a router that takes a least.
- When the page is closed before the wallet answers, the next visit asks the person to look at the
  activity of their wallet. Nothing new is signed until they have.
- Rewards paid in other tokens are not in the rate.
- The vaults are the three of `src/contracts.ts`. They are of the first version of Morpho Vaults.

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
