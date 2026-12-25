---
"@ethect/core": patch
---

A list of calls sent with a signer of a second copy of the package says `TxLost` when the wallet did not answer for one of them. It said `TxPartial`, that the call did not go out, while the wallet may have sent it. A Safe that such a signer executes for gives the handle of its transaction too.
