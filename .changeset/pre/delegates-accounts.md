---
"@ethect/core": patch
---

**A sender that leaves out `delegates` need not answer for its accounts.** Without a `from`, `Tx.delegate`, `Delegation.set` and `Delegation.revoke` could fail with the account lookup. They now give `Tx.Unsupported` as they do with a `from`.
