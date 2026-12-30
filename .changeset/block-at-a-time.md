---
"@ethect/core": patch
---

`Block.at(time)` gives the last block made at a time or before it, on any chain: `yield* Block.at(DateTime.makeUnsafe("2027-01-01"))`. It fails with `Block.NotFound` before the chain started, while a later block could still be the one, and where the node dropped the block. See [the block at a time](https://ethect.dev/reference/block/#at).
