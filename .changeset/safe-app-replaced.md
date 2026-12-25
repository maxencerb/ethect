---
"@ethect/core": patch
---

In an app opened in Safe{Wallet}, a payment that was just executed is no longer said to be `Replaced`. Safe's service calls a transaction cancelled as soon as its nonce is used, until it has seen it run. A page that followed it with `SafeApp.changes` ended there, and its user could pay again.

`SafeApp.status`, `SafeApp.changes` and `Tx.wait` now look at the logs of the Safe, on the node of Safe{Wallet}. What the owners executed is `Executed` or `Failed`, with its transaction. `Replaced` comes once another transaction took the nonce, 10 blocks deep, and its record at Safe's service has that nonce. A payment that executed the next transaction of the Safe is `Executed`, and so is that one. In a test with `TestSafe`, mine these blocks after `page.reject`.
