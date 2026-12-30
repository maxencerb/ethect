---
"@ethect/core": patch
---

A phone connects over WalletConnect in a page whose `localStorage` is full. `Wallets.storage` keeps what has no room in memory, until the page is loaded again, and the log has a warning. The connection failed before, each time, once the person had said yes on their phone.
