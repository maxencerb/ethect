---
"@ethect/core": patch
---

**Only the gas limits of an earlier operation carry over when you give it as `gas`.** Its calls, nonce and fees could take the place of the ones you asked for, even above `maxGasPrice`. The same held for extra fields from a smart account or a paymaster of your own.

An unused paymaster gas limit can no longer make an operation at entry point 0.6 look cheaper than it is under `maxFee`.
