---
"@ethect/core": patch
---

**A batch whose request was stopped no longer holds the changes of the account's code.** `Delegation.revoke`, `Delegation.set` and `Tx.delegate` go out after the batches before them, and the batches that come later wait for them. When Cloudflare Workers had stopped one batch, and one runtime served all requests, a change waited for ever, and every later batch behind it. They notice within seven seconds now, and go on.
