---
"@ethect/core": minor
---

pr: #146

An indexer goes on where it stopped and finds a reorg that happened meanwhile, `Block.refresh` runs a program at each new block, and `Ev.watch` misses no event behind a gateway (#148).

```ts
Ev.pages(Deposit, { address, fromBlock: 19_000_000n, after: store.ends }); // [{ toBlock, hash }]
Ev.watch(Deposit, { address, confirmations: "finalized" }); // or "safe", or a number
```

`maxRange` is the most blocks one request asks for. See [An indexer that survives reorgs](https://ethect.dev/guides/indexer/) and [`Ev.watch`](https://ethect.dev/reference/ev/watch/).

**Breaking:**

- `Ev.Page` has a `head`, the latest block when it was read. A page you build in a test needs it.
- `Ev.pages` and `Ev.watch` fail after 60 seconds with a node that is behind what was read, such as a local node that started again: start the program again. They took it for a reorg.
- `confirmations: Infinity` waits for ever. It was taken for 0.
- The blocks that come while a page is read are one page, and no longer one each.
- A start of `Ev.watch` asks for up to 40 requests, the blocks next to the head are read by their hash, and the number of the latest block is `eth_blockNumber`. A test that lists requests changes.
