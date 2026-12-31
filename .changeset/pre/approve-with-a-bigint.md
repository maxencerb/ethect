---
"@ethect/walletconnect": patch
---

**`approve` says when a property cannot be sent.** With a `bigint` in `sessionProperties` or `scopedProperties`, it died of a `SchemaError`. It now fails with `Unsupported`. The proposal still waits for an answer, as it did.
