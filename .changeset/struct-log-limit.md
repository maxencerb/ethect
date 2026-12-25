---
"@ethect/core": patch
---

**The docs say what `limit` of a struct logger is: a size, in bytes, for geth.** `Debug.traceTransaction(hash, { limit: 100 })` gives two or three logs, not a hundred. anvil counted logs before 1.11, and now does as geth. reth still counts logs. Nothing changes in what is sent.

The package is tested on anvil 1.11. It has the struct logs of a mined transaction without `--steps-tracing`.
