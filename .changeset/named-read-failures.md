---
"@ethect/core": minor
---

A failed read says which read it was, in its message and on the first line of its stack. Twenty reads that leave in one request no longer fail with the same "Reverted without data".

```text
RevertUnknown: symbol() at 0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48 reverted without data
    at symbol() (0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48)
    at symbolOf (/app/portfolio.ts:6:15)
```

- The errors a contract declares say it too: `borrow(5) at 0x5fbd… reverted: Paused()`. The words of a contract, `require(…, "paused")`, stay as they are, to show to a person.
- `Tx.Reverted` names the call from `Tx.send`, `Tx.submit` and `Tx.simulate`: `The call at index 1, deposit(5, 0xf39f…) at 0x5fbd…, reverted: Paused()`.
- `Call.askedOf(error)` gives the call as data, `{ to, function, args }`, for a log or a report.
- `Call.refusals` is the list of the tags of a contract that refuses, to tell it from a node that fails:

```ts
Erc20(token).symbol().pipe(Effect.catchTag(Call.refusals, () => Effect.succeed("?")));
// Effect<string, RpcError | TransportError, …>
```

**Breaking.** The messages of `Revert.Panic`, `Revert.Unknown`, custom errors and `Tx.Reverted` changed. A test that compares one, or a whole error with `deepStrictEqual`, compares the tag and the fields instead:

```ts
assert.strictEqual(error.message, "Paused()"); // before
assert.strictEqual(error._tag, "Paused"); // after
```
