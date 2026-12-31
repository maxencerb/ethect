---
"@ethect/core": patch
---

`Signer.signTransaction` with a wallet compares the call that was signed with the one that was asked. Another address, amount or data is a `Signer.Error` with the reason `Unknown`.
