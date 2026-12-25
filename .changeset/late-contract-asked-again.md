---
"@ethect/core": patch
---

`Delegation.batching` asks for its contract again, twice in a second, before `Tx.send` gives up one transaction for several. A node that was behind used to turn a batch into one transaction per call without a word.

A log at the debug level now says that the calls go one by one, and why.
