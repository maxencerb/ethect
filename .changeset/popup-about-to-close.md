---
"@ethect/core": patch
---

**A request to Coinbase Wallet no longer goes into a popup that is about to close.** The wallet keeps its popup for 200 ms after an answer, then closes it. A request in the first 150 ms goes into that popup, so connecting and paying still take one click. One that came as the popup closed was lost: a signature ended as a refusal, a payment as `TxLost`. It now has a popup of its own. With no click left to open one, it waits up to a second for the first popup to go, then for `CoinbaseWallet.blocked`. A popup that stays is used again.

The popup of `TestCoinbase` does the same: it closed in the turn of its answer. A test that counts popups, or blocks one right after an answer, runs `coinbase.close` first.
