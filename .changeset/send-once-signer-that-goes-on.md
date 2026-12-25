---
"@ethect/core": patch
---

**A signer of your own that pays in another way after a refusal keeps its key of `Tx.sendOnce`.** One that asks a key of the program first, then a relayer when that has no ether, was interrupted while the relayer paid: the key was free, and the next call paid again. It stays now, and the next call fails with a `Tx.Lost` `Unanswered`.

The same with a smart account in the place of the key: the operation that its bundler had refused was given again beside what the relayer paid.
