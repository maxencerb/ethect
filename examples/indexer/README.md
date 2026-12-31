# indexer

Follows tokens and ERC-4626 vaults on several chains, keeps their transfers, deposits and
withdrawals in SQLite, and serves them over HTTP. A program for a server, with no page.

```sh
vp install
cd examples/indexer && vp run dev
```

You need [Foundry](https://getfoundry.sh). `vp install` builds the library. `dev` builds it again
when it has changed, then starts two local chains with a token and a vault, trades on them, and
takes back the last three blocks of the first one every 20 seconds. The log prints requests to try.

## What to look at

| File                               | Shows                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------- |
| [`src/Indexer.ts`](src/Indexer.ts) | the past, then each new block, in one stream per contract, and where it goes on |
| [`src/Store.ts`](src/Store.ts)     | a page and the place to go on from, saved in one transaction                    |
| [`src/api.ts`](src/api.ts)         | the routes, and what is wrong with a request, in words                          |
| [`src/main.ts`](src/main.ts)       | what is followed, and the settings                                              |

A reorg replaces what it changed, also one that happens while the indexer is stopped. A node that is
down, slow or answers 429, a database that refuses, and a bug, stop one contract: the others go on, and
it is tried again. `/status` says what is wrong in a few words, and the log has the whole error.

For a health check, look at `savedAt`: a page is saved for each block, with or without events.

| Request                     | Answer                                                                                       |
| --------------------------- | -------------------------------------------------------------------------------------------- |
| `GET /status`               | each contract: the last block saved and when, the head of its chain, and why it is stuck     |
| `GET /transfers?chain=1`    | transfers, the latest first. Narrow with `contract`, `account` and `limit` (50, 500 at most) |
| `GET /vault-events?chain=1` | deposits and withdrawals, with the same parameters. `account` is the owner                   |
| `GET /balances/:account`    | what the account held of each contract at its `savedBlock`                                   |

A question that is not understood is a 400, and a chain or a contract that is not followed is a 404.

A list has a `next`: give it as `before` to read the page that follows, or stop when it is `null`. An
amount is in the smallest unit of the token, as text. `/balances` has it in decimals too, when the
token says how many it has.

## What it leaves out

- A balance is the sum of the transfers since the first block of the contract. For a token that
  changes balances without a transfer (stETH, aTokens), read `balanceOf` instead.
- The balances of an account with more than 20,000 transfers are a 422: counting them would keep every
  other question waiting. Keep a table of balances if you need these.
- The zero address is where tokens are minted from: its balance is what was minted, below zero.
- What is followed is a list. A contract that a factory deploys later is not found by itself.
- The API has no key and no limit of requests: put it behind something that has.

## On mainnet

```sh
vp run @ethect/core#build
MAINNET_RPC_URL=https://… BASE_RPC_URL=https://… node src/main.ts
```

| Variable                          |                                                                                     |
| --------------------------------- | ----------------------------------------------------------------------------------- |
| `MAINNET_RPC_URL`, `BASE_RPC_URL` | the nodes. They must serve `eth_getLogs` over the whole past: most free ones do not |
| `DATABASE`                        | the SQLite file, `data/indexer.db` by default                                       |
| `PORT`                            | of the API, 4000 by default                                                         |

## Tests

```sh
vp test                                # on local chains
MAINNET_RPC_URL=https://… vp test      # and a real vault, on a fork
```
