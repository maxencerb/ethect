---
"@ethect/core": minor
---

`Tx.sync`: send, and get the receipt in the same request, `eth_sendRawTransactionSync`. It is for a key that signs in your program.

```ts
yield* Tx.send({ to, value }).pipe(Tx.sync());
```

A node without the method gets the usual send. See [`Tx.sync`](https://ethect.dev/reference/tx/sync/).

**Breaking: the `send` of a `Tx.Broadcast` gives a hash or a receipt.** Only code that calls the `send` in context has to look at which came. A `send` of your own that gives a hash stays as it is.

```ts
// before
const hash = yield* send(raw);
// after
const answer = yield* send(raw);
const hash = typeof answer === "string" ? answer : answer.transactionHash;
```
