---
"@ethect/core": patch
---

When several calls of a `Call.all` can leave separately over a wallet given for no chain, the wallet is asked its chain first and with each request. A change it reports fails the group with `WrongChain`. This covers `Call.direct`, a reader of your own, unbatched calls, creations and functions such as `Fn.firstOf` that can ask again.
