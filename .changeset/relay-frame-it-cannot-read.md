---
"@ethect/walletconnect": patch
---

An answer of a relay is passed over when its `id` cannot be written as a text, and the connection goes on. Before, the client of `Relay.webSocket` stopped for good on one: it stayed `Connected`, and no message came any more until the page was loaded again.
