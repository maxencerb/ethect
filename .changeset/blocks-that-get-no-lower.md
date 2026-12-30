---
"@ethect/core": patch
---

`Block.watch`, `Ev.watch` and what waits for a transaction take a block for the parent of another only when it is lower, and a block for the one at a height only when it says that height. A node whose blocks followed each other in a circle was walked without end.
