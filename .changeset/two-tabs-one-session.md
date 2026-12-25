---
"@ethect/walletconnect": patch
---

**Two tabs that share a session no longer undo each other.** A tab that missed a change of the wallet, and then wrote the session itself, put the accounts back that the wallet had taken away. It now reads what the other tab wrote first, and says `accountsChanged`. A tab reads and writes a session under a lock (Web Locks), so this holds on a store that takes its time too, such as IndexedDB.
