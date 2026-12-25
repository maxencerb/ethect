---
"@ethect/core": minor
"@ethect/walletconnect": patch
---

**The `_tag` of `Tx.Handle.Status` is written as every other is**: `"Pending"`, `"Included"`, `"Reverted"` and `"Dropped"`. It was in lower case. Only a signer written by hand gives one, in its `status`.

```ts
// before
status: () => Effect.succeed({ _tag: "included", hashes });
// after
status: () => Effect.succeed({ _tag: "Included", hashes });
```

`@ethect/walletconnect` reads the new words: update both together.
