---
"@ethect/core": minor
---

What a contract says can be written from its values: what a function returns, what a revert carries, the log of an event. They are `Fn.decode`, `Err.decode` and `Ev.decode` the other way, for a test that answers a call itself, a gateway of offchain lookups, or an indexer's test with a log of its own.

```ts
yield* Fn.encodeOutput(Erc20.balanceOf, 7n); // "0x0000…0007"
yield* Err.encode(new EnforcedPause({})); // "0xd93c0665"
yield* Ev.encode(Erc20.Transfer, { from, to, value: 7n }); // { topics, data }
```

- `Fn.encodeOutput` takes the value a read of the function gives: an object for several `outputs`, an `Option` for a function of `Fn.optional`. The calldata of a call stays `Fn.encode`.
- `Err.encode` takes a plain revert too: `new Revert.Reason({ message: "paused" })` is `require(…, "paused")`. For a send that reverted, give the `reason` of its `TxReverted`.
- `Ev.encode` takes a decoded event, or its fields. An indexed `string`, `bytes`, list or struct is its hash, as a decoded event holds it.
- A failure names what is refused: `Transfer: value: Cannot encode uint256: -7 does not fit in uint256`.

**Breaking**, in types only. `Err.Any` is a class whose instances are errors, where they only had a `_tag`: the error of a call of an ABI that is not `as const` has a `message`. A type that spells it out changes:

```ts
type Call = Fn.Data<unknown, { readonly _tag: string }, Fn.Mutability>; // before
type Call = Fn.Data<unknown, InstanceType<Err.Any>, Fn.Mutability>; // after
```
