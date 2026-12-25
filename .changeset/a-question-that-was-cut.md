---
"@ethect/core": patch
---

**A transport is no longer stuck when the request that asked for its chain was cut.** All who use a transport share one `eth_chainId`. A server that runs each request apart, as Cloudflare Workers do, stops what a request asked once its visitor is gone: the answer never came, and with a runtime kept for the whole Worker every later request failed after 30 seconds, until the Worker was started anew. Nobody waits for a question that left five seconds ago any more: the next one asks again.
