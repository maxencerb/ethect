---
"@ethect/core": patch
---

`Deposit.retry` gives the call that runs the very message that failed, to the messenger of the L2, and fails with a `TransportError` when the node says any other call. `Withdrawal.status` holds an `undelivered` whose call runs a message, and no other.
