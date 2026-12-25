---
"@ethect/walletconnect": patch
---

**A payment on a session the wallet ended while the page was closed, or offline, always fails the same way: `Signer.Error`, reason `Disconnected`, nothing was sent.** It was at times `Tx.Lost`, which has the person look in a wallet that never had the request.

Before a request that prompts, the session reads what waits for it at the relay: one more small message to the relay, and none to the phone. `Relay.refresh` is done once what it brought was read.

A request is asked on the chain the app was on when it asked, even when the wallet moved meanwhile and the move is read only then. If the wallet no longer approves that chain, nothing is sent.
