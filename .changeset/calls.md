---
"@ethect/core": minor
---

**`Call.all` takes calls in any shape and answers in that shape, and an answer that is kept is never older than its rule.**

**What breaks**

| Before | Now |
| --- | --- |
| `Call.keyOf(call)` | `Call.cacheKey(call)` |
| `request.state?._tag === "blockNumber"` in a reader of your own | `"BlockNumber"`, and `"Timestamp"`, `"ChainId"`, `"BaseFee"`, `"GasLimit"`, `"Balance"`, `"BlockHash"` |
| A `Call.Request` written by hand with a `state` | Its `state` needs `reads` too |
| `Erc20.symbol` and `Erc20.name` were kept for good | They are kept for a day, by block |
| `Call.caching({ capacity: 200 })` held for `Erc20.decimals`, `symbol`, `name` and `Erc4626.asset` | They keep 10,000. Write `Call.rule(Erc20.decimals, { capacity: 200 })` |
| A `Call.Store` held `"0x00…06"` | `"1797422480000:0x00…06"`: when the node was asked, then the bytes |
| `{ answer, until }` in what `Call.dehydrate` gives | `{ answer, at, until }` |

- **What a store holds already** is read once more from the node. What an older server sent to a page is still taken.
- **A rule of a minute** counts from the question to the node. It counted from the answer, so a slow node made it longer.
- **To keep a token's name for good:** `Call.caching({ functions: [Call.rule(Erc20.symbol, { timeToLive: "Infinity" })] })`.

A reader of your own no longer writes how a value of the chain is read:

```ts
Call.reader({
  call: (request) =>
    request.state ? request.state.reads.plain(request.state, request.block) : ask(request),
});
```

**New**

- **[`Call.all`](https://ethect.dev/reference/call/all/)** takes lists and records nested as you like, with `mode: "result"` too. `undefined` in the place of a call is given back.

  ```ts
  Call.all(
    tokens.map((token) => ({
      symbol: Erc20(token).symbol(),
      units: user && Erc20(token).balanceOf(user),
    })),
  );
  ```

- **[`Call.forget(call)`](https://ethect.dev/reference/call/cache/)** drops what a read kept, so the next one asks the node: `yield* Call.forget(token.allowance(me, spender))` after an approval.
- **[`Call.caching({ store: KeyValueStore.KeyValueStore })`](https://ethect.dev/reference/call/caching/)** keeps answers across restarts, in a table, a folder or the storage of a browser. A store of your own can have a `remove`, and its `get` can give `null`.
- **`Call.Calls`, `Call.Answers`, `Call.Outcomes` and `Call.Failures`** are the types for a function of yours over any calls.

**Repaired**

- On a server that stops a request when its visitor leaves, like Cloudflare Workers, a cut read of `decimals`, or a cut batch with a `window`, held all later ones.
- A read joined the same one on its way over another node of the chain, and failed when that node was down. Readers join over one transport only.
- A page that moved its wallet to another chain could be given the `decimals` of the chain it had left.
- An answer from a store that lets nothing expire, such as `localStorage`, was given for ever. A store that hung held the read for ever: it has one second.
- After a reorg, a read at `{ blockHash, requireCanonical: true }` still said that the block was on the chain: its answer was kept for good.
- A page sent on from hydrated answers could be sent with the full time of the rule, in place of what was left.
- 400 reads at a block the node had pruned sent 799 requests. They stop after three or four.
- A program that gave up a read, with `Effect.timeout`, stayed open for up to 30 seconds. A silent node is also waited for once, where many reads waited twice.
- A read that reverts without data says that there may be no such function at that address, or that it ran out of gas in its multicall.
- 4,000 reads, each at a block hash, take 0.06 seconds of the program's time where they took 9. A hundred reads in a multicall take a third less.
- A program that reads a balance and nothing of the chain's state is 1.2 kB smaller, gzipped. One on `Call.direct` that reads some is 1.3 kB larger.
