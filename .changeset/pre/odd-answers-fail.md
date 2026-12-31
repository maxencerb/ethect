---
"@ethect/core": patch
---

A node that answers with what is no hex, when it is asked which chain it is or for the hash of a block, fails the read with an error you can catch. Before, `Call.blockNumber` or `Call.blockHash` beside another read died with a `SyntaxError`.
