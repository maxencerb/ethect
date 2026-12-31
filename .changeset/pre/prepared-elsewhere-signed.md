---
"@ethect/core": patch
---

`Tx.prepare` gives the whole transaction of a call, for a cold wallet or a service that holds the key: the nonce, the chain, the gas and the fees are in it. A list gives one for each call, with nonces in a row. Nothing is signed, and nothing is sent. See [`Tx.prepare`](https://ethect.dev/reference/tx/prepare/).

```ts
const unsigned = yield* Tx.prepare(Erc20(USDC).transfer(to, amount), { from: treasury });
const digest = yield* Transaction.digest(unsigned);
```
