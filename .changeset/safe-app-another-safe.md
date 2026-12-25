---
"@ethect/core": patch
---

A page opened in Safe{Wallet} no longer proposes a payment to the owners of another Safe. When the user goes to a Safe that Safe{Wallet} showed a moment ago, the page may stay open, and what it asked for went to that Safe. `Tx.submit` and the signatures now ask which Safe is around before each prompt. For another one they fail with `SignerError` `Unauthorized`, and say to load the page again.
