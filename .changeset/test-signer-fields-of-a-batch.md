---
"@ethect/core": patch
---

`TestSigner` refuses a list of `fields` for calls that run as one, with `TxUnsupported` `"atomic"`, as a key with `Delegation.batching` does. It sent the first set and dropped the others.
