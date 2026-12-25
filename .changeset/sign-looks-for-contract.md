---
"@ethect/core": minor
---

**Breaking.** `Signer.signAuthorization` fails with `Tx.NoContract` when there is no contract at the address on the chain. The account that signed used to lose the code it runs, and the transaction said `success`.

It asks as `Tx.delegate` does, and signs when the node does not answer. The zero address and `everyChain` are not looked at. For a contract that is deployed after the signature, say so:

```ts
// before
Signer.signAuthorization(future);

// after
Signer.signAuthorization(future, { deployedLater: true });
```
