---
"@ethect/core": patch
---

`TestSigner` with `atomic: "supported"` refuses `fields` given as a list, one set for each call, with `Tx.Unsupported` `"atomic"`. It runs the calls as one transaction, took the fields of the first call, and dropped the others. `Tx.send` now sends such calls one by one, as it does with the other signers.
