---
"@ethect/core": minor
---

A signer that gives a handle can say which of its calls reverted, and with what. A receipt says neither, when several calls are one transaction.

```ts
const status: Tx.Handle.Status = {
  _tag: "reverted",
  hashes: [hash],
  call: 1, // the second call of those submitted
  data: "0x…", // what it reverted with
};
```

- `Tx.Handle.Status` `"reverted"` has two optional fields, `call` and `data`. `Tx.wait` and `Tx.send` give them as the `call` and the `reason` of `TxReverted`, the reason read with the errors of the calls. With `data`, nothing is run again to find why. `"0x"` is a revert with no data. A wallet gives neither, and its batches read as before.
- `Tx.send` reads a revert with the errors of the call that reverted first, as `Tx.submit` does: two contracts may each have their own class for an error of one signature.
- **Breaking.** `call` of `Signer.Estimate.Reverted` is optional: what estimates several calls as one may not say which would revert. `Tx.submit` then fails with a `TxReverted` that has no `call`. A program that reads it from `Signer.Estimate.Reverted` itself:

```ts
// before
const place: number = error.call;
// after
const place: number | undefined = error.call;
```
