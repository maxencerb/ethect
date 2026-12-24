# morpho-deposit

Three Morpho vaults, their yearly rate, and what you have in each. Deposit and withdraw, in as few
signatures as your wallet and the token allow. React, with no other library than ethect and Effect.

```sh
vp install
cd examples/morpho-deposit && vp run dev
```

You need [Foundry](https://getfoundry.sh). `dev` builds the library, then starts a local chain with
three vaults and the page, with two test wallets that hold 10,000 USDC and 10,000 USDT each. Try a
deposit with both:

| The wallet, and the token                  | The user signs                                      |
| ------------------------------------------ | --------------------------------------------------- |
| runs several calls as one                  | one transaction: approve and deposit                |
| does not, and the token has permits (USDC) | a permit, which costs nothing, then one transaction |
| does not, and the token has none (USDT)    | an approval, then the deposit                       |
| any, with enough allowance left            | the deposit                                         |

## What to look at

| File                                 | Shows                                                                       |
| ------------------------------------ | --------------------------------------------------------------------------- |
| [`src/deposit.ts`](src/deposit.ts)   | the signatures of a deposit and of a withdrawal                             |
| [`src/pending.ts`](src/pending.ts)   | a transaction kept from the signature to its block, and how it can end      |
| [`src/activity.ts`](src/activity.ts) | what the page is doing, found again after a reload and in another tab       |
| [`src/vaults.ts`](src/vaults.ts)     | a rate worked out from the chain, and every vault read in one request       |
| [`src/ethect.ts`](src/ethect.ts)     | the setup, and three hooks: the connection, an action, a read at each block |
| [`src/errors.ts`](src/errors.ts)     | each failure, in words                                                      |

The rate is what borrowers pay in each market of a vault, times the share that is borrowed,
compounded over a year, less the fee of the vault.

## What it leaves out

- Rewards paid in other tokens are not in the rate.
- The vaults are the three of `src/contracts.ts`. They are of the first version of Morpho Vaults.
- USDT could take a signature in place of an approval, with Permit2. [`swap`](../swap) does it.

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
