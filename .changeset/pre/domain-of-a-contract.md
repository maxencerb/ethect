---
"@ethect/core": patch
---

[`TypedData.domainOf(contract)`](https://ethect.dev/reference/signer/typed-data/#domainof) reads the domain that a contract takes signatures for (ERC-5267), with the fields it says it has and no other. It fails when the domain is the one of another contract or another chain.
