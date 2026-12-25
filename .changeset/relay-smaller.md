---
"@ethect/walletconnect": patch
---

A page with WalletConnect is 3 kB smaller, gzipped, and a program with `Relay.webSocket` alone is 16 kB smaller. The relay listens to the WebSocket of the platform itself, and no longer ships Effect's `Socket` with the schemas of its errors.
