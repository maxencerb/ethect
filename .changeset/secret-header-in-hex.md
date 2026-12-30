---
"@ethect/core": patch
---

A header given as a `Redacted` whose value is hex, `0x…`, stays out of the `data` of an `RpcError` when a node repeats it there. The bytes of a revert are left as they are.
