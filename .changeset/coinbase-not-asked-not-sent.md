---
"@ethect/core": patch
---

**A payment that Coinbase Wallet was never asked for is no longer `TxLost`.** The keys of the session did not fit, or the layer was closed before the popup was there: the program was told that its payment may be on its way. It now ends with `Signer.Error`, and can be sent again.
