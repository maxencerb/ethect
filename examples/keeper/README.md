# Keeper

A bot that watches the positions of one Morpho market, and liquidates those that are no longer
healthy.

- At each block it reads the price, the market and every borrower, all at that block.
- What is worth it is simulated, then sent. Several liquidations are on their way at once.
- A transaction that waits too long is sent again with more fees. When it would revert by then,
  it is cancelled.
- Gas has a price limit and a daily budget. Past either, nothing is sent and you are told.
- A stop waits for what was sent. What could not be waited for is in a file, and the next start
  picks it up.

## Try it

You need Node 22.18 or later and [Foundry](https://getfoundry.sh). From the root of the
repository, once: `vp install` and `vp run @ethect/core#build`. Then, here:

```sh
vp run dev
```

It starts a local chain with a market and six borrowers, and a price of ether that falls, then
climbs back. Stop it with Ctrl-C.

## Before you run it with real money

- **It pays with the loan token in its wallet**, and keeps the collateral it seizes. It does not
  sell it, and takes no flash loan.
- **Profit is counted at the price of the oracle**, in the loan token, before gas. Set
  `MIN_PROFIT` above what a liquidation costs you in gas and in selling the collateral.
- **Interest since the last action on the market is not counted.** A position is seen a little
  late in a market nobody touches.
- **One key, one keeper.** Another program that sends with the same key takes its nonces.
- **Everyone sees what it sends.** Others can copy a liquidation out of the public pool.

```sh
RPC_URL=… PRIVATE_KEY=0x… MARKET_ID=0x… FROM_BLOCK=… \
MAX_FEE_GWEI=50 GAS_ETHER_PER_DAY=0.1 MIN_PROFIT=20000000 vp run start
```

| Variable                  |                                                                             |
| ------------------------- | --------------------------------------------------------------------------- |
| `RPC_URL`                 | the node, with `eth_simulateV1`                                             |
| `PRIVATE_KEY`             | of the wallet that pays                                                     |
| `MARKET_ID`, `FROM_BLOCK` | the market, and the block it was created in                                 |
| `MORPHO`                  | the contract, Morpho on mainnet by default                                  |
| `MAX_FEE_GWEI`            | the most it pays for a unit of gas, tip included                            |
| `TIP_GWEI`                | the tip it starts with, 1 by default                                        |
| `GAS_ETHER_PER_DAY`       | what it may spend on gas in a day, UTC                                      |
| `MIN_PROFIT`              | in the smallest unit of the loan token: `20000000` is 20 USDC               |
| `WEBHOOK_URL`             | where alerts are posted, as `{ "text": … }`. Without it they are in the log |
| `STATE_FILE`              | what is in flight and what was spent, `data/state.json` by default          |

## Where things are

| File             |                                                               |
| ---------------- | ------------------------------------------------------------- |
| `src/Keeper.ts`  | the loop: what is read at a block, and what is started        |
| `src/health.ts`  | when a position can be liquidated, and what that brings       |
| `src/deliver.ts` | a transaction from the send to its end: wait, replace, cancel |
| `src/fees.ts`    | what is paid for gas                                          |
| `src/State.ts`   | the file: what is in flight, and the budget                   |
| `src/Alerts.ts`  | the log and the webhook                                       |
| `src/morpho.ts`  | the functions and events of the contract                      |

## Tests

```sh
vp test                        # on a local chain
MAINNET_RPC_URL=… vp test      # and on the real contract, on a fork
```

After a change in `contracts/`, run `node scripts/contracts.ts`.
