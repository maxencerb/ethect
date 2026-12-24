---
"@ethect/core": minor
---

`Tx.speedUp` and `Tx.cancel`: another transaction in the place of one that is not mined yet, at the same nonce. One of them is mined, and never two.

```ts
const insist = <A, E>(call: Call.Call<A, E>) =>
  Effect.gen(function* () {
    let pending = yield* Tx.submit(call);
    for (let raises = 0; raises < 5; raises++) {
      const receipts = yield* Tx.wait(pending).pipe(Effect.timeoutOption("36 seconds"));
      if (Option.isSome(receipts)) return receipts.value;
      pending = yield* Tx.speedUp(pending, { limit: 200n * gwei });
    }
    return yield* Tx.wait(yield* Tx.cancel(pending));
  });
```

- Each fee is an eighth higher, or what the node suggests now if that is more. `limit` is the most to pay for a unit of gas, and `fees` sets them.
- The gas limit and the value stay as they were.
- `Tx.wait` of what they give says what became of the call: its receipt, whichever transaction made it, or `Tx.Dropped` `"cancelled"`. It finds it at once, where a replacement it was not told of takes 10 seconds.
- Mined in between: nothing is sent, and the pending comes back.
- After a cancellation, nothing in the program sends the first transaction again.
- They take a pending read back with `Tx.fromJson`. What a wallet sent fails with `Tx.Unsupported`, reason `"replacement"`: its user does it in the wallet.
- `Tx.Transactions` has `calls`, what was sent last at each nonce, and `others`, the other hashes sent there. What `Tx.toJson` writes of a local key's pending is longer by the data of its calls.
- A `Signer.Sender` of your own has an optional `replace`. Without it, both fail with `"replacement"`.

**Breaking, in types.** `Tx.Unsupported` has one more `reason`: a `switch` over all of them needs a case for `"replacement"`.
