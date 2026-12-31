---
"@ethect/core": patch
---

`Tx.wait` asks the node about 256 transactions at a time. A stored pending can name any number of them, and each was a request at the same moment. A wait for fewer is the same as before, and none is left out of one for more.
