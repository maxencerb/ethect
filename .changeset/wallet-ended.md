---
"@ethect/walletconnect": minor
---

`Wallet.ended` is a stream of the sessions that end, and of who ended each one: `App`, `Wallet` or `Expired`. A wallet can say "Shop disconnected", also of an app that left while the wallet was closed.

A test that gives its own `Wallet.Wallet` has one more member to write: `ended: Stream.empty`.
