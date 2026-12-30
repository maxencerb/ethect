---
"@ethect/core": patch
---

A missing hash in `blobVersionedHashes` beside a sidecar now fails with `Tx.Unsupported` before signing. It threw when the list held `null`.
