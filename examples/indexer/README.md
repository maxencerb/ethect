# Indexer

Follows tokens and ERC-4626 vaults on several chains, keeps their transfers, deposits and
withdrawals in SQLite, and serves them over HTTP.

- The past first, then each new block, in one stream per contract.
- A reorg replaces what it changed, also one that happens while the indexer is stopped.
- Stopped and started again, it goes on where it was. A new contract catches up by itself.
- A node that is down, slow or answers 429 is asked again, and `/status` says what is wrong.

## Try it

You need Node 22.18 or later and [Foundry](https://getfoundry.sh). From the root of the
repository, once: `vp install` and `vp run @ethect/core#build`. Then, here:

```sh
vp run dev
```

It starts two local chains, puts a token and a vault on each, trades on them, and takes back
the last three blocks of the first one every 20 seconds. The log prints requests to try.

## The API

| Request                     | Answer                                                                                       |
| --------------------------- | -------------------------------------------------------------------------------------------- |
| `GET /status`               | each contract: the last block saved, the head of its chain, and what is wrong if it is stuck |
| `GET /transfers?chain=1`    | transfers, the latest first. Narrow with `contract`, `account` and `limit` (50, 500 at most) |
| `GET /vault-events?chain=1` | deposits and withdrawals, with the same parameters. `account` is the owner                   |
| `GET /balances/:account`    | what the account holds of each contract that is followed                                     |

A list has a `next`: give it as `before` to read the page that follows, or stop when it is
`null`. An amount is in the smallest unit of the token, as text. `/balances` has it in decimals
too, when the token says how many it has.

A balance is the sum of the transfers since the first block of the contract. For a token that
changes balances without a transfer (stETH, aTokens), read `balanceOf` instead.

## Run it on real chains

What is followed is the list at the top of `src/main.ts`: a chain, an address, and the block
the contract was deployed in.

```sh
MAINNET_RPC_URL=… BASE_RPC_URL=… vp run start
```

| Variable                          |                                                                                     |
| --------------------------------- | ----------------------------------------------------------------------------------- |
| `MAINNET_RPC_URL`, `BASE_RPC_URL` | the nodes. They must serve `eth_getLogs` over the whole past: most free ones do not |
| `DATABASE`                        | the SQLite file, `data/indexer.db` by default                                       |
| `PORT`                            | of the API, 4000 by default                                                         |

## Where things are

| File             |                                                                    |
| ---------------- | ------------------------------------------------------------------ |
| `src/source.ts`  | what is followed, and which events                                 |
| `src/Indexer.ts` | the stream of each contract, where it starts again, and the status |
| `src/Store.ts`   | the tables, and the one transaction that saves a page              |
| `src/api.ts`     | the routes                                                         |
| `src/node.ts`    | a node, with a limit on how long it may take                       |

## Tests

```sh
vp test                        # on local chains
MAINNET_RPC_URL=… vp test      # and against a real vault, on a fork
```

After a change in `contracts/`, run `node scripts/contracts.ts`.
