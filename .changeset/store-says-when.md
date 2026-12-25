---
"@ethect/core": minor
---

**An answer from a store is never older than the rule of the read.** A value now says when it was read. An answer 59 seconds old, found by another server, was kept a minute more under a rule of a minute, and a store that lets nothing expire, as `localStorage`, gave it for ever.

What `Call.Store` holds changes. The key is the same.

```ts
// before: the bytes the contract answered
store.set("1:latest:0xa0b8…", "0x00…06", timeToLive);
// after: when the node was asked, and the bytes
store.set("1:latest:0xa0b8…", "1797422480000:0x00…06", timeToLive);
```

A value written before is read once more from the node. A store no longer has to let a key expire, and its `get` can give `null`, as `localStorage`, Redis and Cloudflare KV do.

A value with no time, or with one of a time to come, is read from the node.
