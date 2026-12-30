---
"@ethect/walletconnect": minor
---

**An app has another identity at each relay.** `Relay.webSocket` keeps it under a name of its own for each host. Two relays over one store had the same one, so a session made on the first was asked on the second, where nobody reads. It fails with `Ended` now, and says to connect again.

The sessions that were made on a relay given to `Relay.webSocket` end once with this release: their users connect again. Those on Reown's relay, of `WalletConnect.layer` and `Relay.reown`, go on.
