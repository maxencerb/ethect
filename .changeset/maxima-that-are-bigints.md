---
"@ethect/core": patch
---

A `maxFee` or a `maxGasPrice` that is no `bigint`, as `0.0004` or a text from a configuration, fails with `Tx.Unsupported`, reason `InvalidOption`, and nobody is asked. A `maxFee` threw a `TypeError`.
