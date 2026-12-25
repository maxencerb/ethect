---
"@ethect/core": patch
---

**A request to Coinbase Wallet no longer goes into a popup that is about to close.** The wallet closes its popup itself, a moment after an answer. A signature asked right after the connection went into that popup and ended as a refusal, and a payment as `TxLost`. It now has a popup of its own. With no click left to open one, it waits up to a second for the first one to go, then for `CoinbaseWallet.blocked`. A popup that stays is used again.
