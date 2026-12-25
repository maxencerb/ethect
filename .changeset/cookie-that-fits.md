---
"@ethect/core": patch
---

A wallet that gives 79 accounts or more is remembered. The cookie of `Connection.toCookie` and `Connection.remembered` was longer than a browser keeps: it was dropped without a word, and the next visit started from the wallet before. It now has the first accounts, as many as fit, and the state has them all once the wallet is asked.
