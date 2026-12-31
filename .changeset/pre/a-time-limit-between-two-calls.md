---
"@ethect/core": patch
---

A `timeout` of `Tx.send` that is over just as a call is in its block says so. At one point between two operations it said that nothing was sent, and `Tx.isUnsent` was `true` of a payment that was made. A list that was cut there gave the call that was in the block as one that never left.

[`Tx.isUnsent`](https://ethect.dev/reference/tx/failures/#txisunsent) is `false` too for a failure of `Tx.receipt`, `Safe.status`, `Safe.changes`, `Safe.get`, `UserOperation.send`, `Deposit.wait`, `Deposit.retry`, and `of`, `status`, `changes` and `prove` of `Withdrawal`. What they ask about was sent. It was `true` when the node did not answer them: a program that sent, asked one of them and retried all of it paid twice.
