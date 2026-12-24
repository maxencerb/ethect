---
"@ethect/core": minor
---

`Tx.speedUp` and `Tx.cancel`: another transaction in the place of one that is not mined yet, at the same nonce. One of them is mined, and never two.

```ts
// `settled` waits for as long as nobody answers: it is on the page of the failures
const insist = <A, E>(call: Call.Call<A, E>) =>
  Effect.gen(function* () {
    let pending = yield* Tx.submit(call);
    // refused, or at the limit: what was sent before still stands, so it is still waited for
    const orAsBefore = Effect.orElseSucceed(() => pending);
    for (let raises = 0; raises < 5; raises++) {
      const receipts = yield* settled(pending, [call]).pipe(Effect.timeoutOption("36 seconds"));
      if (Option.isSome(receipts)) return receipts.value;
      pending = yield* Tx.speedUp(pending, { limit: 200n * gwei }).pipe(orAsBefore);
    }
    // no limit: it has to win
    return yield* settled(yield* Tx.cancel(pending).pipe(orAsBefore), [call]);
  });
```

- Each fee is an eighth higher, or what the node suggests now if that is more. `limit` is the most to pay for a unit of gas, and `fees` sets them. Besu asks for a tenth more of what is paid, base fee included: a raise it refuses is sent once more, with a tenth of the base fee in the tip.
- The gas limit and the value stay as they were.
- `Tx.wait` of what they give says what became of the call: its receipt, whichever transaction made it, or `Tx.Dropped` `"cancelled"`. It finds it at once, where a replacement it was not told of takes 10 seconds.
- `Tx.wait` goes on while anything waits at the nonce of the transaction, whoever sent it: a raise from another program, or from a wallet. One of the two is mined, and says what became of the other.
- Mined in between: nothing is sent, and the pending comes back.
- After a cancellation, nothing in the program sends the first transaction again.
- They take a pending read back with `Tx.fromJson`. What a wallet sent, and a pending stored without its `calls`, fail with `Tx.Unsupported`, reason `"replacement"`: its `message` says why, and `Tx.wait` still follows it.
- A transaction in which the account delegates is sped up with its authorization, and is not cancelled: it takes two nonces. One that carries blobs is neither: send the call again with its `sidecar`. Both fail with `"replacement"`, and nothing is sent.
- `Tx.Transactions` has `calls`, what was sent last at each nonce, and `others`, the other hashes sent there. What `Tx.toJson` writes of a local key's pending is longer by the data of its calls.

**Breaking, in types.**

- `Tx.Unsupported` has one more `reason`: a `switch` over all of them needs a case for `"replacement"`.
- A `Signer.Sender` of your own has a `replace`. One that does not decide its nonces says that it cannot:

```ts
// before
const sender: Signer.Sender["Service"] = { accounts, capabilities, submit, status, signTransaction };

// after
const replace: Signer.Sender["Service"]["replace"] = () =>
  Effect.fail(new Tx.Unsupported({ reason: "replacement", message: "Do it on the page of the service" }));
const sender: Signer.Sender["Service"] = { accounts, capabilities, submit, status, signTransaction, replace };
```
