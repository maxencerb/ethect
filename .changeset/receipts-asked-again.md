---
"@ethect/core": patch
---

A wait for more than eight transactions asks for the receipts of a block in one request again after a node refused it once, as a node with a rate limit does. Until now one refusal turned that off for as long as the transport lived, and each receipt was asked for on its own at every block. A node without the method is still not asked for it again.
