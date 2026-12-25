---
"@ethect/core": patch
---

A wave of reads at a block the node does not have fails after two or three requests

Before, the reader halved the multicall down to each call: 400 reads at a pruned block sent 799 requests, and as many once the requests of the day were used up. It now asks for the smallest call there is first, and stops when the node refuses that one too. A node is no longer remembered as refusing state overrides because of such a block.
