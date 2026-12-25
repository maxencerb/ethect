---
"@ethect/core": patch
---

A `Tx.wait` in an app opened in Safe{Wallet} asks Safe's service less often while the owners take their time: every 2 seconds in the first minute, then less and less, down to every 15 seconds after 7 minutes. On a chain with a block every 2 seconds, that is about 300 questions in the first hour and no longer 1,800. `SafeApp.changes` goes from every 5 seconds to every 15 in the same way, unless you give it an `interval`. A computer whose clock is set back no longer holds the wait or the next prompt.
