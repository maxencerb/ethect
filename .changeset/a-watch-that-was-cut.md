---
"@ethect/core": patch
---

**`Block.watch` and `Tx.wait` hear of new blocks again when the request that asked for them was cut.** All who watch a transport share one poller, which the first of them starts. A server that runs each request apart, as Cloudflare Workers do, stops its timers with that request. With one runtime for all of them, every later `Block.watch` gave one block at most and then nothing, and a `Tx.wait` that needed a block never ended. A poller that is five seconds late is not joined any more: the next one who watches starts another.
