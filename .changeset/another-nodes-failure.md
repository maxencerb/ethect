---
"@ethect/core": patch
---

A read that waits for the same read of another transport of its chain no longer fails with that node's failure: it asks its own node. One transport whose node was down failed the reads of a healthy one beside it.
