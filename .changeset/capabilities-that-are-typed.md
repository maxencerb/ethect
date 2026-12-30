---
"@ethect/core": patch
---

The `capabilities` of a send are typed for the two that apps use, `paymasterService` and `dataSuffix`. A misspelt key compiled, and the wallet dropped it. Any other name is still open. One that is `undefined` is not asked for.

```ts
Tx.send(calls, { capabilities: { paymasterService: { uri } } }); // no longer compiles
Tx.send(calls, { capabilities: { paymasterService: { url, optional: true } } });
```

**Breaking:** the type of the option is `WalletCapabilities.Asked`. It was `WalletCapabilities.Request`, which is still what a wallet receives.

```ts
const capabilities: WalletCapabilities.Request = { paymasterService: { url } }; // before
const capabilities: WalletCapabilities.Asked = { paymasterService: { url } }; // after
```
