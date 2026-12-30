---
"@ethect/core": patch
---

`Block.refresh` asks a node for its latest block alone, and no longer for the blocks that came in between. On Base it sends half of the requests, and a fifth of them with `Block.Interval` at one second. See [Block.refresh](https://ethect.dev/reference/block/#refresh).
