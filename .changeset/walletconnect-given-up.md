---
"@ethect/walletconnect": patch
---

**A user who gives a wallet up, and picks it again, always gets a new code.** `cancel` in the turn its code was asked for had left the wallet with none until the page was loaded again. Given up while the store was read, it showed a code that nobody waited for.
