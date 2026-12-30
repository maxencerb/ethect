---
"@ethect/walletconnect": patch
---

A frame of a relay that cannot be read is passed over, and the connection goes on. Before, the client of `Relay.webSocket` could stop for good on one: it stayed `Connected`, and no message came any more until the page was loaded again.
