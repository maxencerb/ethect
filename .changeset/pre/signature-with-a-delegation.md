---
"@ethect/core": patch
---

[`Signature.verify`](https://ethect.dev/reference/signature/verify/), `verifyMessage` and `verifyTypedData` read a signature that carries the delegation of its account (ERC-8010, a draft): an account that has not delegated yet is asked with the code it signed for.
