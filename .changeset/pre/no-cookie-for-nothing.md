---
"@ethect/core": patch
---

**A page writes no cookie before its user connects a wallet.** `Connection.remembered`, and so `Connection.page`, wrote one that says nothing at each first visit. It also wrote over a cookie that another release of the package had left, and that this one cannot read. Both stay as they are now, until the user connects a wallet or leaves one.
