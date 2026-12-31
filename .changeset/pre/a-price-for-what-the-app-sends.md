---
"@ethect/walletconnect": patch
---

**A wallet that signs a transaction for the app to send keeps the price it showed.** When the app named a legacy or EIP-2930 transaction and left its price out, the signer asked for the price again. It could sign for more than the `maxFee` of `Wallet.estimate`. The request that comes back now holds the price. On a chain with no base fee, a wallet that sends by itself still asks for it again.
