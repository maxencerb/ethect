---
"@ethect/core": patch
---

**A page that signs with a wallet ships less.** `Signer.wallet`, `Signer.connected` and a connection ask the wallet, and no longer carry the subscriptions they never opened. A sign-in with a wallet goes from 57.8 to 51.5 kB gzipped, and a page that sends an ERC-20 transfer from 120.2 to 118.0 kB.
