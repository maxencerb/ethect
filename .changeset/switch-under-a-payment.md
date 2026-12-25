---
"@ethect/core": patch
---

**`Connection.switchChain` no longer moves a wallet that shows a payment for another chain.** Rainbow sends an open payment on the chain it is on when the user approves: a chain selector could send a payment for Ethereum on Base. It now fails with `SignerError` `RequestPending`, as a signature for another chain does, and the wallet is asked nothing. Two signers over one provider also know of each other's requests.
