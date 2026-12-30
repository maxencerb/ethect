---
"@ethect/core": minor
---

The `capabilities` of a send are typed for the two that apps use, `paymasterService` and `dataSuffix`. A wrong field in one of them compiled, and the wallet dropped it. Any other name is still open. One that is `undefined` is not asked for.

**Breaking:** a wrong field in one of these two no longer compiles.

```ts
Tx.send(calls, { capabilities: { paymasterService: { uri } } }); // before
Tx.send(calls, { capabilities: { paymasterService: { url, optional: true } } }); // after
```

The type of the option has a name, `WalletCapabilities.Asked`. `WalletCapabilities.Request` is still what a wallet receives.
