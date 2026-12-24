---
"@ethect/core": minor
---

`Signer.wallet` puts `chainId` in the transaction it asks a wallet to send with `eth_sendTransaction`, so that a wallet that changed chain meanwhile can refuse it. Rabby does. A wallet that refuses what it is asked to sign because it is on another chain, typed data included, gives `SignerError` `"ChainMismatch"`, in place of `"Unknown"`.

`TestWallet` refuses a transaction for another chain than its own with `-32602`, as Rabby does, and as the profile `rabby`. The profiles `ambire`, `metamask`, `rainbow` and `safe` send it on their chain, as those wallets do. The provider of a Safe refuses one that is not for the chain of the Safe.

**Breaking for a test:** the params of `eth_sendTransaction` have a `chainId`.
