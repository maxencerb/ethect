---
"@ethect/walletconnect": patch
---

**`approve` says when a property cannot be sent.** With a `bigint` in `sessionProperties` or `scopedProperties`, it broke the program with a `TypeError`. It now fails with `Unsupported`, and the proposal still waits for an answer.
