---
"@ethect/walletconnect": patch
---

**`Relay.webSocket` and `Relay.reown` read and write over the `Socket` of Effect.** Nothing in your code changes. A page that has WalletConnect is 2 to 3 kB larger, gzipped, unless it has `Transport.webSocket`: that code is the same.
