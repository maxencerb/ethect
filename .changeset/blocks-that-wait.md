---
"@ethect/core": patch
---

`Block.watch` keeps 4,096 blocks for a watcher that is slower than the chain, where they waited without limit. Further behind, the oldest go, and the stream starts over from the next: its `parentHash` is of no block that was given, as after a long sleep.
