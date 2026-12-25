---
"@ethect/core": minor
---

**A send, a submit and a wait take a time limit that says what may have left.** `timeout` is a key of `Tx.send`, `Tx.submit` and `Tx.wait`, and `Tx.timeout` is piped.

```ts
const receipt = yield* Tx.send(call, { timeout: "2 minutes" });

// a limit on each send of a program
const both = program.pipe(Tx.timeout("2 minutes"));
```

An `Effect.timeout` says `TimeoutError`, and the payment may still be made. This one fails with what is known:

| When the time is over | It fails with |
| --- | --- |
| nothing left, and no wallet was asked | `Signer.Error` `TimedOut`: nothing was sent |
| a wallet shows its prompt | `Tx.Lost` `TimedOut`: it may still be approved. For a batch, with its `pending` |
| it was sent, and is not in a block, or not as deep as asked | `Tx.Lost` `TimedOut`, with its `pending`, its nonce and its `receipts` |
| a part of a list was sent | `Tx.Partial`, whose `cause` is a `Signer.Error` `TimedOut`. When nobody answered for the last one: `1 call may have gone out, and the second did not` |

`Tx.sendOnce` takes it too, as one limit for the signature and the wait. What was sent stays under the key, and the next call waits for it.

Under a `Sender` of your own it is always a `Tx.Lost` once its `submit` runs: it may have sent something else before, or in another way.

Giving up takes nothing back. Wait for `pending` again, or replace it with `Tx.cancel(pending)`, also when the node had not answered yet.

`Tx.speedUp` and `Tx.cancel` take it too. They fail with a `Tx.Lost` `TimedOut`, whose `pending` has the payment and what may have left in its place: store it, wait for it, or press again with it.

`Deposit.wait` of `@ethect/core/op-stack` ends at its `timeout` too, with a `Tx.Lost` `TimedOut`.

A `timeout` that is no duration, such as `"120"` from a configuration, fails with `Tx.Unsupported`, reason `InvalidOption`, before anything is asked.

**Breaking:** `TimedOut` is a new reason of `Signer.Error` and of `Tx.Lost`. A `switch` over all of them needs a case for it. `Tx.speedUp`, `Tx.cancel` and `Deposit.wait` can fail with a `Tx.Lost`, and `Tx.wait` and `Deposit.wait` with a `Tx.Unsupported`.
