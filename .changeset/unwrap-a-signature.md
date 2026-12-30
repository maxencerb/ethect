---
"@ethect/core": patch
---

[`Signature.unwrap(signed)`](https://ethect.dev/reference/signature/unwrap/) takes apart the signature of an account that is not deployed yet (ERC-6492): the `factory` and `factoryData` that deploy it, and the `signature` a contract takes.
