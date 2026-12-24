---
"@ethect/core": minor
---

`Tx.Dropped` of a wallet's batch or of a user operation has a `handle`, `{ kind, id }`: a program knows which of its sends will not be mined. Its message was "The wallet gave up on the batch", whoever sent it. It now names what was submitted: "What was submitted (eip5792 0x…) will not be mined: something else took its nonce, or its time is over".
