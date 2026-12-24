---
"@ethect/core": minor
---

A failed read says which read it was, in its message and on the first line of its stack. Twenty reads that leave in one request no longer fail with the same "Reverted without data".

```text
RevertUnknown: symbol() at 0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48 reverted without data
    at symbol() (0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48)
    at symbolOf (/app/portfolio.ts:10:3)
    at symbolOf (definition) (/app/portfolio.ts:5:25)
```

- The errors a contract declares say it too: `borrow(5) at 0x5fbd… reverted: Paused()`. The words of a contract, `require(…, "paused")`, stay as they are, to show to a person.
- `Tx.Reverted` names the call from `Tx.send`, `Tx.submit` and `Tx.simulate`: `The call at index 1, deposit(5, 0xf39f…) at 0x5fbd…, reverted: Paused()`. A wallet that runs several calls as one does not say which reverted: the message is then `A call reverted: …`.
- `Call.callOf(error)` gives the call as data, `{ to, function, args }`, for a log or a report.
- `Call.contractTags` is the list of the tags of a read that failed for the contract, to tell it from a node that fails:

```ts
Erc20(token).symbol().pipe(Effect.catchTag(Call.contractTags, () => Effect.succeed("?")));
// Effect<string, RpcError | TransportError, …>
```

The arguments of a failed call are in its message, and so in your log: the signature given to a `permit` is one.

**Breaking.** The messages of `Revert.Panic`, `Revert.Unknown`, custom errors and `Tx.Reverted` changed. A text in the message of a custom error is between quotes: `NotListed(name: "usdc")`.

Such an error of a read is no longer equal to the same error of another read, nor to one made with `new`: `Equal.equals` and `deepStrictEqual` compare the message. A `Revert.Reason` and an `AbiError` are equal as before. A test compares the tag, and the fields one by one:

```ts
assert.strictEqual(error.message, "Paused()"); // before
assert.deepStrictEqual(error, new Paused({})); // before
assert.strictEqual(error._tag, "Paused"); // after, for both
```
