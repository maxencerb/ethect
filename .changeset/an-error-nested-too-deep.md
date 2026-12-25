---
"@ethect/core": patch
---

**A node cannot end a program with the `data` of an error.** An error whose `data` is nested a few thousand levels deep, 14 kB of JSON, overflowed the stack: the call died with a `RangeError` that no `catchTag` sees. It fails with its `RpcError` now, whose `data` has a hundred levels at most.
