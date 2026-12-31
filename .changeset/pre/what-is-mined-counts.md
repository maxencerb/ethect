---
"@ethect/core": patch
---

`Tx.speedUp` and `Tx.cancel` count what is mined already of a list in their `maxFee`, for what it paid. They held the rest to the whole maximum, so the list could take more than it.
