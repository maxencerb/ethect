---
"@ethect/core": patch
---

[`Signature.unwrap(signed)`](https://ethect.dev/reference/signature/unwrap/) takes apart the signature of an account that is not deployed yet (ERC-6492): the `factory` and `factoryData` that deploy it, and the `signature` a contract takes. For an account that has not delegated yet (ERC-8010), it gives the `authorization`, and the call that makes the account ready.
