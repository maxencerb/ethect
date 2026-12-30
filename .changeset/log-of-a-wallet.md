---
"@ethect/core": minor
---

**Breaking:** the Debug log of a wallet's request has its method, its time `ms` and its `outcome`: `answered`, `interrupted`, or `refused` with the `reason` and the `code`. The annotations `params`, `answer`, `error` and `interrupted` are gone.

They held the URL of the node that is offered to a wallet with `wallet_addEthereumChain`, the message that a person signs, and the signature.
