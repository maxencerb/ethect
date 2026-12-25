---
"@ethect/core": patch
---

**A payment is no longer asked while the wallet still asks its user to change chain.** Rainbow signs on the chain it is on when its user approves. A switch to Base that nobody had answered, then a payment on Ethereum: the user agreed to both, and paid on Base. The payment now fails at once with `Signer.Error` `RequestPending`, and the message says what waits in the wallet.

- What the wallet still asks is known to every signer of the same provider. A page that builds a signer for each click had each of them move the wallet under the prompt of the one before.
- A wallet that answers a switch a moment before it has moved is asked where it is for two seconds, every 100 ms. It failed at once with `ChainMismatch`, after its user had agreed.
