---
"@ethect/core": patch
---

A list that goes one call at a time, and is cut while `Tx.send` waits for one of them, fails with `Tx.Partial`: `sent` is what went out, and `failedAt` the first call that was never signed. It was a `Tx.Lost` whose `pending` had the calls sent so far, so a program that waited for it again took the whole list for paid. The same when nobody answers that wait. The last call of a list, and a list that left whole, still give `Tx.Lost`. From a key, `sent` keeps the nonce and the fields of each transaction, so `Tx.speedUp(sent)` and `Tx.cancel(sent)` take it.

`Tx.Lost` has a `failedAt` too: of a list, the first call that was never signed. A list that is cut in the same way, after a wallet's batch or from a Safe or a smart account, gives it, since its `pending` is a handle, which `Tx.Partial` does not hold.
