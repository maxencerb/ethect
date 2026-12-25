---
"@ethect/core": minor
---

**A call that only reads is refused by `Tx.send`, `Tx.submit`, `Tx.plan` and `Tx.estimate`, and by `Fee.estimate`.** It compiled, and a transaction paid for an answer nobody got.

```ts
// before: it compiled, and sent a transaction
yield* Tx.send(Erc20(usdc).balanceOf(me));

// after: This call only reads: run it with yield*, or give it to Tx.simulate
const balance = yield* Erc20(usdc).balanceOf(me);
```

`Tx.Sendable` is the type of a call that can be sent, for a function of your own over any of them, and `Tx.Simulatable` of one that `Tx.simulate` and `Tx.preview` take: the same, and the reads. `Tx.Reverts<C>` and `Tx.Fails<C>` are what the calls `C` add to `Tx.Failure`. The type of `Tx.send` is now read in an editor in a few lines.

A type that does not say what a call does, such as `Call.Call<unknown, unknown>`, still takes a read. It is refused as it runs: `Tx.send`, `Tx.submit`, `Tx.plan` and `Tx.sendOnce` fail with `Tx.Unsupported`, reason `Read`, before anybody is asked.

**Breaking:** a list typed as reads and writes together no longer goes to these functions. To send a read all the same, send its bytes: `yield* Call.encode(Erc20(usdc).balanceOf(me))`.
