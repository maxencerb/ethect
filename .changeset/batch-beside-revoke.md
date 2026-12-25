---
"@ethect/core": patch
---

A batch of `Delegation.batching` sent at the same time as `Delegation.revoke`, or as a delegation to another contract, no longer says `success` with none of its calls run.

- What changes the code of an account goes out alone: after the batches before it, and before those after it.
- A batch sent while the account is about to run another contract is refused with `TxUnsupported` `Atomic`. It used to replace that contract without a word.
