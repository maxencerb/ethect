---
"@ethect/core": patch
---

**`Tx.wait` asks again for what another wait asked and never heard.** The waits of a transport ask the node once per block, and share the answer. When the request that asked had been stopped, as Cloudflare Workers do, the others waited for it with no end. They ask again after five seconds.
