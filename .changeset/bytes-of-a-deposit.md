---
"@ethect/core": patch
---

[`Deposit.parse(raw)`](https://ethect.dev/reference/op-stack/deposit/#parse) of `@ethect/core/op-stack` reads the bytes of a deposit transaction, type `0x7e`. A `Deposit.Transaction` says with `isSystemTx` whether the chain itself made it.

**Breaking:** a `Deposit.Transaction` that you make by hand has `isSystemTx` too, which is `false` on every chain since 2023.
