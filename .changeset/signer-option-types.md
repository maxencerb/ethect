---
"@ethect/core": patch
---

`Signer.WalletOptions` and `Signer.DigestAccount` are exported: the options of `Signer.wallet` and `Signer.connected`, and what `Signer.fromSign` takes. A package that passes one of these on, as in `export const connected = Signer.connected`, now compiles with `declaration: true`.
