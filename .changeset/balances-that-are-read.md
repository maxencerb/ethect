---
"@ethect/core": patch
---

`Tx.preview` fails with `TxUnsupported` when a node answers with no balance where the code that reads them gives one. It was a defect. `Withdrawal.status` looks at no more games than it asked for.
