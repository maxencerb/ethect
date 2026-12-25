---
"@ethect/walletconnect": patch
---

**A code that is given up is closed in the wallet too.** When `approval` is interrupted, or the code is closed, a wallet that already shows the proposal is told (`wc_pairingDelete`), so the user is not left saying yes to an app that stopped waiting. A wallet that approves all the same is still told that its session is over.
