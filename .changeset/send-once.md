---
"@ethect/core": minor
---

**`Tx.sendOnce(calls, { key })` makes one payment for one key, whatever happens to the page or the server.**

A double click, a reload, a second tab or a crash asks for no second signature. What was sent under the key is waited for, and gives the same receipt.

```ts
const pay = Tx.sendOnce(Erc20(USDC).transfer(shop, 25_000_000n), {
  key: "invoice-7",
  timeout: "2 minutes",
  onSent: (sent) => Effect.log("on its way", Tx.id(sent)),
}).pipe(Effect.provide(Tx.Once.page));
```

**New**

- **[`Tx.sendOnce`](https://ethect.dev/reference/tx/send-once/)** sends, waits and gives the receipts. `onSent` runs once the payment is out, before the wait, so a page can show the hash. It runs again in a program that starts again and finds the payment.
- **`Tx.Once`** says where the keys are kept. `Tx.Once.page` is `localStorage` with a lock that the tabs share. `Tx.Once.stored` is one process over a `KeyValueStore`. `Tx.Once.make({ claim, swap })` is several servers over a table of yours.
- **`Tx.forget(key)`** frees a key, once a person has looked in their wallet.

**What a key does**

- **Other calls under the same key are not sent.** They fail with `Tx.Unsupported`, reason `OtherCalls`, and `sent` is what was sent.
- **Two alike payments under two keys are both made.** The last digits of the fees tell them apart, 65,535 wei for a unit of gas at most. [Four cases](https://ethect.dev/reference/tx/send-once/#two-payments-alike) cannot be told apart, such as fees of your own or a Safe.
- **A page closed while the wallet was asking** leaves a payment nobody knows of. The next call is a `Tx.Lost` that says so, and the key stays.
- **A call that ended before the wallet was asked** frees its key. One that ended with the prompt open keeps what the person answers, while the page is there.
- **A payment of a Safe that another account sent, and that reverted,** can still be executed by anybody. The key stays, and the next call asks the Safe before anything is signed.
- **A server that was killed** sends the same signed bytes again when the node, or the bundler of a smart account, does not have them.

The [guide](https://ethect.dev/guides/send-once/) has a page and a server.
