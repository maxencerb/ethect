# keeper

Watches the positions of one Morpho market, and liquidates those that are no longer healthy. A
program for a server, that holds a key and sends by itself.

```sh
vp install
cd examples/keeper && vp run dev
```

You need [Foundry](https://getfoundry.sh). `vp install` builds the library. `dev` builds it again
when it has changed, then starts a local chain with a market and six borrowers, and a price of ether
that falls, then climbs back.

## What to look at

| File                               | Shows                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------- |
| [`src/Keeper.ts`](src/Keeper.ts)   | the loop: the price, the market and every borrower read at one block, what is started |
| [`src/deliver.ts`](src/deliver.ts) | a transaction from its note to its end: sign, save, send, send again, cancel          |
| [`src/State.ts`](src/State.ts)     | the notes and the gas budget, in one file                                             |
| [`src/fees.ts`](src/fees.ts)       | what is paid for gas, and the most                                                    |
| [`src/health.ts`](src/health.ts)   | when a position can be liquidated, and what that brings                               |
| [`src/Alerts.ts`](src/Alerts.ts)   | the log and the webhook, with no secret in either                                     |

**It pays once.** Before a transaction leaves, a note of it is on the disk: its nonce, its signed bytes,
every hash that nonce ever had, what it repays and the most it can cost. What is sent again keeps its
nonce, so one of them is mined at most.

- **An answer is lost**: the same bytes are sent again.
- **The node refuses it**: nothing was sent. Its note goes, and the next block decides again.
- **It waits for too long**: it is signed again with more fees, up to your limit, or cancelled when it
  would revert.
- **The program stops**, in any way: the next start sends what the notes say, and waits for the end of
  each before anything new.
- **A note cannot be written**, or the gas budget has no room for it: nothing is sent, and you are told.
- **The notes cannot be read**, or are of another key or chain: it ends, says so, and leaves them.

## What it leaves out

Read this before you run it with real money.

- **It pays with the loan token in its wallet**, and keeps the collateral it seizes. It does not sell
  it, and takes no flash loan.
- **Profit is counted at the price of the oracle**, in the loan token, before gas. Set `MIN_PROFIT`
  above what a liquidation costs you in gas and in selling the collateral.
- **Interest since the last action on the market is not counted.** A position is seen a little late in
  a market nobody touches.
- **Morpho may take any amount of the loan token from its wallet**, once and for good. Whoever has its
  key has the rest: give it a wallet of its own, with what a few liquidations need, and `chmod 600 .env`.
- **It reads every account that ever borrowed**, at each block, also one that has paid back. In a market
  with thousands of them, drop those that owe nothing for a while.
- **One key, one keeper.** Another program that sends with the same key takes its nonces.
- **Everyone sees what it sends.** Others can copy a liquidation out of the public pool.

## On mainnet

Write the settings in `.env`, which git ignores: a key on the command line stays in the history of the
shell.

```sh
vp run @ethect/core#build
node --env-file=.env src/main.ts
```

It ends by itself only when something is wrong that it cannot try again, with a code that is not 0.
Let a supervisor start it again (systemd, a container, pm2).

| Variable                  |                                                                                                     |
| ------------------------- | --------------------------------------------------------------------------------------------------- |
| `RPC_URL`                 | the node                                                                                            |
| `PRIVATE_KEY`             | of the wallet that pays                                                                             |
| `MARKET_ID`, `FROM_BLOCK` | the market, and the block it was created in                                                         |
| `MORPHO`                  | the contract, Morpho on mainnet by default                                                          |
| `MAX_FEE_GWEI`            | the most it pays for a unit of gas, tip included                                                    |
| `TIP_GWEI`                | the tip it starts with, 1 by default                                                                |
| `GAS_ETHER_PER_DAY`       | what it may spend on gas in a day, UTC                                                              |
| `MIN_PROFIT`              | in the smallest unit of the loan token: `20000000` is 20 USDC                                       |
| `WEBHOOK_URL`             | where alerts are posted, as `{ "text": … }`. Without it they are in the log                         |
| `STATE_FILE`              | the notes and what was spent, `data/state.json` by default. Keep it: it is of one key and one chain |

## Tests

```sh
vp test                                # on a local chain
MAINNET_RPC_URL=https://… vp test      # and the real contract, on a fork
```
