---
"@ethect/core": minor
---

A smart account whose paymaster could not take its due is told so. The paymaster takes it after the calls, and when it cannot, the entry point undoes all of them. `Tx.wait` and `Tx.send` said "A call reverted without data", and a person was told that the vault had refused.

```ts
Tx.send(calls).pipe(
  Effect.catchTag("TxReverted", (error) => Effect.succeed(error.message)),
);
// before: A call reverted without data
// after, from entry point 0.7:
//   The calls ran, and were undone: the paymaster 0x… could not take its due after them.
//   It reverted: transfer amount exceeds allowance
// after, on entry point 0.6:
//   The calls were undone. Either one of them reverted without data, or they all ran and the
//   paymaster 0x… could not take its due: look at what the account approved to it
```

- `TxReverted` has an optional `undone`: what undid the calls when none of them is known to have reverted. There is then no `call`, and `reason` is what the paymaster reverted with. Its Schema writes it.
- `Tx.Handle.Status` `"reverted"` has the same optional field, for a signer of your own.
- Entry point 0.6 logs nothing when it happens, and a call that reverted without data looks the same: the message says both.
