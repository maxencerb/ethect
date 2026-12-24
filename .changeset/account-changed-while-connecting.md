---
"@ethect/core": patch
---

An account the user changes while a wallet connects is no longer missed. A wallet gives its accounts, then says its chain. A change between the two was lost: the page stayed on the account before, or connected to a wallet that gave it none. `Connection.connect` and `Connection.reconnect` now end with the accounts the wallet said last. No request is added.
