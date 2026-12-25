---
"@ethect/core": patch
---

**`Tx.sendOnce` no longer waits for ever behind a call that its server stopped.** Two calls with one key share one payment. When Cloudflare Workers had stopped the first one, and one runtime served all requests, a visitor who came back to pay waited for good. The second call now notices within seven seconds, and goes on with what is under the key: what was sent is waited for, and is not signed again.
