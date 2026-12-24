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
- The blocks that come while a page is read or saved are one page, and no longer one each. At the head a page is still one block, when each is saved before the next one comes.
- The limit of eight more nodes is read from their refusal: Nitro, 1RPC, Blast, BlockPI, MEV Blocker, Pocket, Tenderly and Base Azul. They refuse one request, and no longer one for each half.
- `Ev.pages` and `Ev.watch` no longer end when a node behind a gateway does not have a new block yet ("header not found"): its logs are asked for again, for about two seconds.
- When a node runs out of time over a range, the message of the failure names `maxRange`.

New types: `Ev.Cursor` and `Ev.PagesOptions`.
