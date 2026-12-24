---
"@ethect/core": minor
---

A signer that gives a handle can say which of its calls reverted, and with what. A receipt says neither, when several calls are one transaction.

```ts
const status: Tx.Handle.Status = {
  _tag: "reverted",
  hashes: [hash],
  call: 1, // the index of the call among those submitted, from 0
  data: "0x…", // what that call alone reverted with
};
```

- `Tx.Handle.Status` `"reverted"` has two optional fields, `call` and `data`. `Tx.wait` and `Tx.send` give them as the `call` and the `reason` of `TxReverted`, the reason read with the errors of the calls. With `data`, nothing is run again to find why. `"0x"` is a revert with no data. A wallet gives neither, and its batches read as before.
- A signature of one call names it: when it reverts, the `call` of the `TxReverted` is there even if the signer left it out. An index that is not one of the calls is left out.
- **Breaking.** `Tx.send` tries the errors of the call that reverted before those of the other calls, as `Tx.submit` does. The class of a reason changes when two calls signed together each declare a class of their own for the same error:

```ts
class VaultPaused extends Err.make("Paused", {}) {} // declared by the first call
class RouterPaused extends Err.make("Paused", {}) {} // declared by the second

// the second call reverts with Paused() in its block
error.reason; // before: a VaultPaused. After: a RouterPaused
```

- **Breaking.** `call` of `Signer.Estimate.Reverted` is optional: what estimates several calls as one may not say which would revert. `Tx.submit` then fails with a `TxReverted` that has no `call`. A program that reads it from `Signer.Estimate.Reverted` itself:

```ts
// before
const place: number = error.call;
// after
const place: number | undefined = error.call;
```
