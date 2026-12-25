---
"@ethect/core": minor
---

**An indexer saves one value to go on from, and a watch goes on after a node that was away: nothing is missed, and nothing comes twice.**

**What breaks**

| Before | Now |
| --- | --- |
| `Ev.watch` and `Ev.pages` failed with a `TransportError`, reason `MalformedResponse`, when every block they remember was replaced | They fail with `Ev.Replaced`, tag `"EvReplaced"` |
| The error type of `Ev.watch`, `Ev.pages` and `Ev.Source` | It has `Ev.Replaced` too |
| An `Ev.Page` made by hand, in a test | It needs `ends` and `replaces` |

A program that asked again after every failure went on for ever there, with a table that stayed wrong. Empty the store first:

```ts
index.pipe(
  Effect.tapErrorTag("EvReplaced", () => store.empty),
  Effect.retry(Schedule.spaced("10 seconds")),
);
```

**New**

- **[`page.ends`](https://ethect.dev/reference/ev/pages/)** is what to save to go on from a page, and `after` takes it back as it is. A program kept the ends of 64 pages itself. What was saved before still goes on.

  ```ts
  save({ fromBlock, events, ends }) {
    this.deposits = [...this.deposits.filter((one) => one.log.blockNumber < fromBlock), ...events];
    this.ends = ends;
  }
  ```

- **[`page.replaces`](https://ethect.dev/reference/ev/pages/)** is `true` when a reorg replaced blocks of the pages before: what was saved from `fromBlock` on is wrong.
- **[`retry`](https://ethect.dev/reference/ev/watch/)** of `Ev.watch` and `Ev.pages` asks again after a node that was away, and goes on after the last event it gave: `Ev.watch(Deposit, { address: vault, retry: Schedule.spaced("5 seconds") })`.
- **[`Block.Retry`](https://ethect.dev/reference/block/)** is the same for `Block.watch`: `Stream.provideService(Block.Retry, Schedule.spaced("5 seconds"))`.

**Repaired**

- When a node started again as another chain, such as an anvil, a store could hold the events of both. `Ev.watch` gives the old ones again with `log.removed`.
- `Ev.watch` missed an event on a node that counts the logs of each transaction from 0. `Ev.logs` and `Ev.pages` gave one twice when the node did.
- `Block.watch` skipped blocks when the nodes behind one URL were a few blocks apart.
- On a server that stops a request when its visitor leaves, as Cloudflare Workers do, `Block.watch` gave one block and then nothing, and `Tx.wait` never ended.
- `Ev.watch` and `Block.watch` over a transport that is read one way and pushes another went silent after a read that failed.
- `Ev.pages` waited 60 seconds, or stopped, after a reorg deeper than its pages. It starts again after the first block, or from `fromBlock`.
