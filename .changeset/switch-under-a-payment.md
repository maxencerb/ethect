---
"@ethect/core": patch
---

**`Connection.switchChain` no longer moves a wallet that shows a payment for another chain.** Rainbow sends an open payment on the chain it is on when the user approves: a chain selector could send a payment for Ethereum on Base. It now fails with `SignerError` `RequestPending`, as a signature for another chain does, and the wallet is asked nothing.

The other way around, a payment for another chain is refused while the wallet asks its user to switch: they could agree to the switch first, and pay there. One for the chain it goes to waits for the switch. And a wallet that says yes before it has moved is asked where it is for two seconds: it failed at once with `ChainMismatch`.
