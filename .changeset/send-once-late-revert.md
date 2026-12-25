---
"@ethect/core": patch
---

**`Tx.sendOnce`: a wallet that says late that the calls would revert frees the key.** The call had ended, by its `timeout` or an interruption, and the prompt was still open. A refusal freed the key and a revert did not: the next call failed with a `Tx.Lost` `Unanswered`, until somebody called `Tx.forget`. Nothing was sent in either case.
