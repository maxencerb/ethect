---
"@ethect/core": patch
---

A transaction that ethrex refuses fails with its reason, as with the other clients: `InsufficientFunds`, `GasTooLow`, `FeeTooLow` or `ReplacementUnderpriced`. Before, most of them took three seconds and gave the `RpcError` of the node, and a replacement that pays too little was told as `FeeTooLow`. See [the reasons of a failure](https://ethect.dev/reference/signer/#failures).
