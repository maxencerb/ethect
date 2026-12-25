---
"@ethect/core": minor
---

**`Tx.sendOnce` says what it sent before the wait.** Its option `onSent` runs once the payment is under its key, so a page shows the hash while it waits. A program that starts again and finds the payment there runs it again.

```ts
Tx.sendOnce(Erc20(USDC).transfer(shop, 25_000_000n), {
  key: "invoice-7",
  onSent: (sent) => Effect.log("on its way", Tx.toJson(sent)),
});
```

It has no failure of its own, and costs no payment: when it dies, or the `timeout` is over during it, the next call waits for the same one.
