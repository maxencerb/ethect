---
"@ethect/walletconnect": patch
---

**Two tabs that share a session no longer undo each other.** A tab that missed a change of the wallet, and then wrote the session itself, put the accounts back that the wallet had taken away. It now reads what the other tab wrote first, and says `accountsChanged`.
