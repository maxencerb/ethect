---
"@ethect/core": patch
---

**An app in a Safe finds a payment whose owner signed after its time limit.** `Tx.wait(error.pending)` of a `Tx.Lost` `TimedOut` follows it: pending while the prompt is open, then the receipts. Before, that wait asked Safe{Wallet} about an id it had never heard of, and ended after ten minutes with "Request failed", also when the payment was made.
