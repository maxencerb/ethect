---
"@ethect/core": patch
---

**`Connection` hears Rainbow change account.** `Eip1193.layer(provider)` listened to the provider's `message` events for as long as it lasted, a layer made for one request included. The provider Rainbow announces hears nothing more once its last listener is removed, so a connection to it never heard `accountsChanged` nor `chainChanged`. The layer now listens from its first subscription on: a request adds no listener to a wallet. A subscription (`eth_subscribe`) still does, for as long as it lasts. After a disconnection and a new connection in the same page, Rainbow still says nothing until a reload: that bug is its own.
