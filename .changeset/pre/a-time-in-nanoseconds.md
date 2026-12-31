---
"@ethect/walletconnect": patch
---

`WalletConnect.connect` and `Relay.webSocket` give `InvalidOption` for a time of zero or less in nanoseconds, such as `0n`. Writing the time in the message used to throw.
