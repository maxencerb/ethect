---
"@ethect/core": minor
---

**Breaking.** `Wallets.all` takes a list, as `Signer.all` and `Transport.fallback` do: `Wallets.all([Wallets.browser, WalletConnect.wallets])` replaces `Wallets.all(Wallets.browser, WalletConnect.wallets)`.
