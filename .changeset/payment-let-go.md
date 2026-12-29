---
"@ethect/core": patch
---

**A payment that never left the page says so when the app lets go of the wallet.** Its error now has `data: { sent: false }`, and a signer fails with `SignerError` `Disconnected`. Before, it was `TxLost`, as if somebody could still have the payment.

- **[Coinbase Wallet](https://ethect.dev/reference/coinbase/)**: when its layer closes after the click, and before the request is posted in the popup.
- **[`Eip1193.make`](https://ethect.dev/reference/eip1193/make/)**, and a Safe that holds the page: when the request comes after the layer has closed.

A payment that was posted stays `TxLost`: the person may have approved it.
