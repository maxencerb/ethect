---
"@ethect/core": patch
---

A state read checks the number or hash of the header it gets. With `requireCanonical: true`, it asks for the block at that height too. A node can still have the header of a block a reorg replaced.

When `Call.baseFee` needs the header, the reads beside it keep `requireCanonical` too.
