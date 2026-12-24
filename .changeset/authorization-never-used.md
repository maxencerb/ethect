---
"@ethect/core": patch
---

A key that delegates no longer stops when another program's transaction is mined at the nonce of its own. The nonce of its authorization was never used, and all that was sent after it waited without a word. The next send takes that nonce.
