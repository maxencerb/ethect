# morpho-deposit

Three Morpho vaults, their yearly rate, and what you have in each. Deposit, withdraw, in as few
signatures as your wallet and the token allow. React, with no other library than ethect and Effect.

```sh
bun install
vp run @ethect/core#build   # once: the examples use the built package
cd examples/morpho-deposit && vp dev
```

`vp dev` starts a local chain with [Foundry](https://getfoundry.sh)'s anvil, puts three vaults on it,
and gives the page two test wallets with 10,000 USDC and 10,000 USDT each. Try a deposit with both:

| The wallet, and the token                  | The user signs                                      |
| ------------------------------------------ | --------------------------------------------------- |
| runs several calls as one                  | one transaction: approve and deposit                |
| does not, and the token has permits (USDC) | a permit, which costs nothing, then one transaction |
| does not, and the token has none (USDT)    | an approval, then the deposit                       |
| any, with enough allowance left            | the deposit                                         |

| File                          | Holds                                                                    |
| ----------------------------- | ------------------------------------------------------------------------ |
| `src/chain.ts`                | the chain, and the node the page reads from                              |
| `src/ethect.ts`               | the app and its hooks: the wallets, the connection, a read at each block |
| `src/contracts.ts`            | the vaults, and the functions the page calls                             |
| `src/vaults.ts`               | what a vault holds, what it pays, and what an account has in it          |
| `src/deposit.ts`              | the signatures of a deposit and of a withdrawal                          |
| `src/pending.ts`              | what was signed, kept until it is in a block                             |
| `src/activity.ts`             | what the page is doing, found again after a reload and in another tab    |
| `src/errors.ts`               | each failure, in words                                                   |
| `test/morpho-deposit.test.ts` | what a person does, in a real browser                                    |

## Your own node

```sh
VITE_RPC_URL=https://… vp build                # the page, on mainnet, through your node
MAINNET_RPC_URL=https://… vp dev               # the page, on a local fork of mainnet
```

A URL given to the build is in the page: anyone can read it. Restrict its key to your site.

## The rate

The page computes it from the chain. For each market a vault lends to: what borrowers pay, times the
share that is borrowed, compounded over a year. The rate of the vault is the mean of its markets by
what it lends to each, less its fee. Rewards paid in other tokens are not in it.

## Tests

`vp test` opens the page in a headless Chromium: `bunx playwright install chromium` once. With
`MAINNET_RPC_URL`, the tests run against the real vaults on a fork, but for those that have to change
what a vault accepts.
