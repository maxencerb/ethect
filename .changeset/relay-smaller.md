---
"@ethect/walletconnect": patch
---

A program with `Relay.webSocket` alone is 12 kB smaller, gzipped, and a page with `WalletConnect.layer` 1 kB. The relay listens to the WebSocket of the platform itself, and no longer ships Effect's `Socket` with the schemas of its errors.
