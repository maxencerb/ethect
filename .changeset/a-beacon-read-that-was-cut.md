---
"@ethect/core": patch
---

**`Blob.beacon` asks for the clock of the chain again when the read that asked was cut.** The first read asks when the chain began, and the others wait for it. When the server had stopped that read, as Cloudflare Workers do, and one runtime served all requests, every later read of a blob waited for ever. Nobody waits for an answer that was asked for five seconds ago any more.
