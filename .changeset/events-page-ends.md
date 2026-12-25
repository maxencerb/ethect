---
"@ethect/core": minor
---

A page of `Ev.pages` says what to save to go on from it: `page.ends`, which `after` takes back as it is.

Before, a program kept the ends of the last 64 pages itself, and took out those that a reorg replaced:

```ts
save({ fromBlock, toBlock, hash, events }) {
  this.deposits = [...this.deposits.filter((one) => one.log.blockNumber < fromBlock), ...events];
  this.ends = [...this.ends.filter((end) => end.toBlock < fromBlock), { toBlock, hash }].slice(-64);
}
```

Now it writes one value over the one before, in one transaction with the events:

```ts
save({ fromBlock, events, ends }) {
  this.deposits = [...this.deposits.filter((one) => one.log.blockNumber < fromBlock), ...events];
  this.ends = ends;
}
```

`ends` holds the first block that was read too, which no page ends with. It tells another chain from a reorg. After a node of development that started again, or a reorg deeper than the pages, the pages start again at `fromBlock`, or after the first block: they waited 60 seconds, or failed with `Ev.Replaced`.

What was saved before goes on: `after` takes the same list. What breaks: an `Ev.Page` you make yourself, in a test, needs the new field.
