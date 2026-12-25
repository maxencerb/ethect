---
"@ethect/core": patch
---

A wave of reads at a block the node does not have fails after three or four requests

Before, the reader halved the multicall down to each call: 400 reads at a pruned block sent 799 requests, and as many once the requests of the day were used up. It now asks for the smallest call there is, then for one read alone, and stops when the node refuses both in the words it refused the multicall with. A node is no longer remembered as refusing state overrides because of such a block.
