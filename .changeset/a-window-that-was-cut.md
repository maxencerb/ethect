---
"@ethect/core": patch
---

**A batch with a `window` leaves when the request that opened it was cut.** The timer of `Call.batching({ window })`, and of `Transport.http(url, { batch: { window } })`, is of the call that opened the batch. A server that runs each request apart, as Cloudflare Workers do, stops it with its request. With one runtime for all of them, every later call joined that batch, and waited for ever or for its timeout. The first call after the window sends it now, and opens another one. With no `window`, nothing changes.
