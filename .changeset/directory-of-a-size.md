---
"@ethect/walletconnect": patch
---

`WalletConnect.directory()` reads up to 8 MiB of a page of Reown's directory, which has 300 kB. A longer one is a failure of `Wallets.more`, `Unexpected`, as any answer that is no list of wallets.
