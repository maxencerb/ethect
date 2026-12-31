---
"@ethect/core": minor
---

**Breaking:** the `use` of `Signer.Nonces` takes `count`, how many nonces the transaction takes, before `send`, and it is no longer optional. A strategy that did not name it compiled, and gave the next payment a nonce that an authorization had used. Now it does not compile. See [`use`](https://ethect.dev/reference/signer/nonces/#use).

```ts
// before
const mine: Signer.Nonces = { use: (account, chainId, send, count = 1) => … };
Signer.Nonces.serial.use(me, chainId, (nonce) => …);

// after
const mine: Signer.Nonces = { use: (account, chainId, count, send) => … };
Signer.Nonces.serial.use(me, chainId, 1, (nonce) => …);
```
