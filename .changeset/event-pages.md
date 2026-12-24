---
"@ethect/core": minor
---

**An indexer goes on where it stopped, a program can act on the newest block, and a range of blocks can be given a width.**

`Ev.pages` takes the pages of an earlier run in `after`, and finds a reorg that happened while it was stopped:

```ts
// before: compare the hash you saved with the chain, and go back by hand
const last = yield* Eth.getBlockByNumber(store.cursor - 1n, false);
const fromBlock = last?.hash === store.hash ? store.cursor : store.cursor - 64n;
Ev.pages(Deposit, { address, fromBlock });
// after
Ev.pages(Deposit, { address, fromBlock: 19_000_000n, after: store.ends }); // [{ toBlock, hash }]
```

`Block.refresh` runs an effect at each new block, one at a time and always at the newest one. A failure is a `Result`, of the run or of the node, and the next block runs again:

```ts
Block.refresh(() => vault.convertToAssets(shares)); // Stream<Result<bigint, …>, never, …>
```

`maxRange`, on `Ev.logs`, `Ev.pages` and `Ev.watch`, is the most blocks one request asks for, from the first one on.

What changes:

- `Ev.Page` has `head`, the latest block when the page was read. A page you build by hand, as in a test, needs it.
- The last eight blocks are read by their hash, and a range by number ends before them. Behind a gateway, a node that is a little behind answered a range with fewer logs and no error, and a page missed some. The blocks that come while a page is read or saved are one page, and no longer one each.
- A page follows the one before it by its hash. A reorg between two requests no longer leaves logs of a block that was replaced, also when a node behind a gateway still gives them.
- `Ev.pages` waits 60 seconds for a node that is behind the last page saved, then fails, and the message says where both are. It fails too when none of 64 pages in `after` is on the chain. Both were taken for a reorg before.
- `Ev.pages` and `Ev.watch` no longer end when a node behind a gateway does not have a new block yet ("header not found"): its logs are asked for again, for 60 seconds.
- `Ev.watch` over HTTP ends when a node of development starts again: the node never gets back to the blocks that were read. It fails after 60 seconds, and the message says so: start the program again. It took its logs back and went on before.
- The limit of nine more nodes is read from their refusal: Nitro, 1RPC, Alchemy, Blast, BlockPI, MEV Blocker, Pocket, Tenderly and Base Azul. They refuse one request, and no longer one for each half. A limit is forgotten after 100 ranges, since another node may answer by then.
- A refusal that speaks of requests per second or per minute is `RateLimited`, whatever else it says.
- When a node runs out of time over a range, the message of the failure names `maxRange`.

New types: `Ev.Cursor` and `Ev.PagesOptions`.
