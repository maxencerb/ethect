---
"@ethect/core": patch
---

A batch of `Delegation.batching` sent beside `Delegation.revoke`, or beside a delegation to another contract, no longer says `success` with none of its calls run.

- What changes the code of an account goes out alone: after the batches before it, and before those after it.
- After a revoke, a batch delegates again, also when the node is behind and has not seen the revoke.
- A batch sent when the account runs another contract, or is about to, is refused with `TxUnsupported` `Atomic`. It used to replace that contract without a word when the delegation was not mined.
- A change of the code with a nonce set by hand, below a batch that waits, is refused with `TxUnsupported` `Signing`.
- An authorization of the account in the `fields` of a batch is read like `Tx.delegate`: one to another contract is refused.
