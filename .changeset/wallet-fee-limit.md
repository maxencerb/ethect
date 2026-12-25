---
"@ethect/walletconnect": minor
---

**A [`Tx.limit`](https://ethect.dev/reference/tx/options/#limit) around a wallet holds for all that an app has it sign and send.** While gas costs more, nothing is signed, and the app is told to ask again later.

A signer that keeps no limit, such as another wallet, is not asked: the app is told `4200`, and the log says why.
