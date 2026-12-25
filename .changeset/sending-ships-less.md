---
"@ethect/core": patch
---

**A program that sends is smaller.** What it sends, and what it says when that fails, are the same. In kB, minified and gzipped:

| Program                      | Before | After |
| ---------------------------- | -----: | ----: |
| send with `window.ethereum`  |  114.9 | 110.1 |
| send from a key              |  133.6 | 131.5 |
| list wallets, connect, send  |  122.4 | 120.5 |
| deploy a contract            |  139.5 | 137.4 |
| propose to a Safe            |  123.3 | 121.2 |

The Schema of `Tx.Reverted` ships when a program names `Tx.Reverted`, a page on a wallet ships no `PubSub`, and a chain with no URL of its own ships no JSON-RPC batches. A program that reads over HTTP is 0.5 kB smaller.
