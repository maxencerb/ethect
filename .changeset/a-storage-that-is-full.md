---
"@ethect/walletconnect": patch
---

**A phone connects in a page whose storage is full.** `WalletConnect.layer` keeps in memory what its store refuses, until the page is loaded again, and the log has a warning. Before, the page had no code to show, or the connection failed once the person had said yes on their phone. The side of a wallet does nothing with a request that it cannot write down, as before.
