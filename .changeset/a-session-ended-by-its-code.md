---
"@ethect/walletconnect": patch
---

A session is no longer ended by its own code after a reload. When a page was closed as soon as its session was kept, and the store of the next page was slow, the wallet was told a minute later that the session was over. The page went on showing it.
