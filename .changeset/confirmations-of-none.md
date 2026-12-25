---
"@ethect/core": patch
---

**`confirmations` that is no whole number of at least 1 is refused.** `0`, `NaN` or `1.5` was read as a depth: one that came from a setting nobody had set gave the receipt of the last block. `Tx.wait`, `Tx.send`, `Tx.sendOnce` and `Deposit.wait` now fail with a `Tx.Unsupported` `Confirmations`, before anything is signed or asked. So they do with `Tx.confirmations(n)`, piped.

**Breaking:** `Tx.Unsupported` is one of the failures of `Tx.wait` and `Deposit.wait`, and `Confirmations` one of its reasons. A `switch` over all of them has one more.
