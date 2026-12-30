---
"@ethect/walletconnect": patch
---

A payment asked for as the wallet ends the session says that the session is over and that nothing was sent. It said "The wallet failed at eth_sendTransaction", and `Tx.send` took that for a payment that may be out.
