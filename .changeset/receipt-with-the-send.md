---
"@ethect/core": minor
---

`Tx.sync`: send, and get the receipt in the same request.

```ts
yield* Tx.send({ to, value }).pipe(Tx.sync());
yield* Tx.send({ to, value }, { sync: "2 seconds" });
program.pipe(Tx.sync()); // every send of a program
```

Once the transaction is signed, one request leaves, `eth_sendRawTransactionSync`. The node answers when it is in a block, for 5 seconds at most, and `Tx.send` goes on from that receipt: confirmations, a revert and its reason. Not mined in time, the wait goes on. A node that refuses the request gets the same bytes with `eth_sendRawTransaction`, at once. One without the method is not asked for it again for 5 minutes. Of several transactions, the last one goes this way. It is for a key that signs in the program: a wallet, a Safe and a bundler send as before, and so does `Tx.submit`.

The `send` of a `Tx.Broadcast` may give a receipt in place of a hash. `Tx.send` then does not ask for it.

**Breaking.** `Tx.Broadcast["send"]` gives `Hash | Receipt`. A program that calls the `send` in context and reads a hash has to look at which of the two came:

```ts
const answer = yield* send(raw);
const hash = typeof answer === "string" ? answer : answer.transactionHash;
```
