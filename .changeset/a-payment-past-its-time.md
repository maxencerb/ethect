---
"@ethect/walletconnect": patch
---

`Relay.memory` refuses a message whose `until` is past, as `Relay.webSocket` does. It used to pass it on to everyone listening, and keep it for whoever came later.
