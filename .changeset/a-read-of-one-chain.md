---
"@ethect/core": patch
---

Through a wallet given for no chain (`Eip1193.layer(provider)`), what the library asks about one chain, such as the status of a transaction of a Safe, keeps its check of the chain when other reads leave at the same time. It joined their request, and was given the answer of whichever chain the wallet had moved to. The other reads no longer fail with it either.
