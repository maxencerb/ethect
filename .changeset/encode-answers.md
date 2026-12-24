---
"@ethect/core": minor
---

What a contract says can be written from its values: what a function returns, what a revert carries, the log of an event. They are `Fn.decode`, `Err.decode` and `Ev.decode` the other way, for a test that answers a call itself, a gateway of offchain lookups, or an indexer's test with a log of its own.

```ts
yield* Fn.encodeOutput(Erc20.balanceOf, 7n); // "0x0000…0007"
yield* Err.encode(new Paused({})); // "0xd93c0665"
yield* Ev.encode(Erc20.Transfer, { from, to, value: 7n }); // { topics, data }
```

- `Fn.encodeOutput` takes the value a read of the function gives: an object for several `outputs`, an `Option` for a function of `Fn.optional`. The calldata of a call stays `Fn.encode`.
- `Err.encode` takes a plain revert too: `new Revert.Reason({ message: "paused" })` is `require(…, "paused")`.
- `Ev.encode` takes an indexed `string`, `bytes`, list or struct as its hash, as a decoded event holds it.

No breaking change.
