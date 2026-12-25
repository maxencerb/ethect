---
"@ethect/core": patch
---

**`Tx.sendOnce(calls, { key })` sends once under a key.** A double click, a reload, a second tab or a crash asks for no second signature: what was sent under the key is waited for, and gives the same receipt.

`Tx.Once` says where a key is kept, and who may write it. It has a layer for each place:

- `Tx.Once.page`: `localStorage`, and a lock that the tabs of a site share. There is nothing else to give.
- `Tx.Once.stored`: one process, over a `KeyValueStore`.
- `Tx.Once.make({ claim, swap })`: several servers, over a table of yours. Each step is one statement.

```ts
const pay = Tx.sendOnce(usdc.transfer(shop, 25_000_000n), { key: "invoice-7" });

runtime.runPromise(pay.pipe(Effect.provide(Tx.Once.page)));
```

One key is one payment. Other calls under it are not sent, and fail with a `Tx.Unsupported` `OtherCalls`, whose `sent` is what was sent: `Tx.wait` takes it. A `switch` over every `reason` of `Tx.Unsupported` has one more.

When a page closed while the wallet was asking, nobody knows whether it was sent, and the next call is a `Tx.Lost` that says so. A person looks in their wallet, and `Tx.forget(key)` frees the key.

With a key of the program, what is signed is kept before it leaves. A server that was killed finds its payment, and sends the same bytes again when the node does not have them.
