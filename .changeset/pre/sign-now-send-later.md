---
"@ethect/core": minor
---

pr: #155

`Tx.fromSigned` waits for a transaction that was signed before and sent as bytes. `Tx.submit` takes `{ batch }`, as `Tx.send` does.

```ts
const signed = yield* Signer.signTransaction(call); // keep it
yield* Eth.sendRawTransaction(signed.raw); // twice is the same as once
const [receipt] = yield* Tx.wait(Tx.fromSigned(signed));
```

See [Sign, then send](https://ethect.dev/reference/signer/sign-transaction/).
