---
"@ethect/core": patch
---

**An extension that blocks the popup of Coinbase Wallet is told as the browser is.** Some make `window.open` give `undefined`. The request then failed with a `TypeError`, and `CoinbaseWallet.blocked` said nothing. It now has the request that waits, for the button of your page.
