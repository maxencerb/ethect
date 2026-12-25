---
"@ethect/core": patch
---

Several sends in one `Effect.all` keep the types of what can fail and of what is needed. `Tx.send`, `Tx.submit`, `Tx.speedUp` and `Tx.cancel` gave `any` for both there, and `Effect.runPromise` refused the program.
