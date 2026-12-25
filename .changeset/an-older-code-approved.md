---
"@ethect/walletconnect": patch
---

**`approval` goes on when the person approves the code of the page before.** On a phone the browser closes a page while the person is in the wallet, and the new page may show its own code before they say yes to the old one. `approval` waited for the new code alone. It gives the session of the old one now, and gives the new code up.

Interrupting `approval` leaves a session that is in `WalletConnect.sessions` already. A program that raced `approval` with `WalletConnect.changes` ended the session it had just got.
