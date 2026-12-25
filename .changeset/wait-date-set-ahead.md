---
"@ethect/core": patch
---

**A clock set ahead no longer ends a wait too soon.** `Tx.wait` says that a transaction is lost after two minutes in which the node knew nothing of it, and it measured them on the date of the machine. A date set ahead by a time server, in the middle of a wait, ended it after a few seconds with a `TxLost`, and a payment signed again on that word may be paid twice. A date set back made it wait for as long as the difference. Every delay of a wait is now measured with a clock that only goes up.
