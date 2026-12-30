---
"@ethect/core": patch
---

An invalid `loadTimeout` for Coinbase Wallet fails the request before the popup opens. The request could wait forever.
