---
"@ethect/core": minor
---

pr: #107

A failed read says which read it was: `symbol() at 0xa0b8… reverted without data`. So do `Tx.Reverted`, and the errors a contract declares. `Call.contractTags` tells a contract that refused from a node that failed:

```ts
Erc20(token).symbol().pipe(Effect.catchTag(Call.contractTags, () => Effect.succeed("?")));
```

**Breaking for a test: messages have other words**, those of reverts, of `Tx.Reverted`, of values that are refused, of the params of a request, and of `Address`. And an error of a read is no longer equal to one made with `new`. Compare the tag, and the fields one by one:

```ts
assert.strictEqual(error.message, "Paused()"); // before
assert.deepStrictEqual(error, new Paused({})); // before
assert.strictEqual(error._tag, "Paused"); // after, for both
```

**Breaking: a field of a custom error named `message` that is no `string` is under `message_`**, in `new` and in `Err.schema` too. The `message` of an error is always the error in words.

```ts
// error ExecutionFailed(uint256 commandIndex, bytes message)
error.message; // before: "0x39d35496"
error.message_; // after: "0x39d35496"
```

**Breaking:** an `InvalidAddressError` you build needs a `reason`, as `{ _tag: "Length" }`. The others are `Characters`, `Checksum` and `Nonce`.
