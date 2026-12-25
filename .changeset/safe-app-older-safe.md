---
"@ethect/core": patch
---

An app connects to a Safe{Wallet} that does not say all of its Safe, such as an older one that an organisation runs itself. The wallet, `SafeApp.status`, `SafeApp.changes` and the signatures take the address and the chain. The version, which a signature depends on, is asked of the Safe itself when it is not given. `SafeApp.info` still needs the whole.
