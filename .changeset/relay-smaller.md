---
"@ethect/walletconnect": patch
---

A program with `Relay.webSocket` alone is 14 kB smaller, gzipped: 43 kB, from 57. A page with `WalletConnect.layer` keeps its size, 112 to 113 kB. The relay listens to the WebSocket of the platform itself, and no longer ships Effect's `Socket` with the schemas of its errors.
