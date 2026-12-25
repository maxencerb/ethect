---
"@ethect/core": patch
---

`Block.watch` no longer skips blocks when the nodes behind one URL are a few blocks apart. A node that did not have the block before a head yet was taken for a chain that started over, and the blocks in between were never given. That block is now asked for again.

Nor does it start over in its first seconds, when a node that is a block behind shows a head below the first one it gave.
