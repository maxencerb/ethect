---
"@ethect/core": patch
---

[`Order.hash(order)`](https://ethect.dev/reference/signer/typed-data/#hash), on a struct of `TypedData.make`, gives the hash that an exchange names an order by. `Order.typeHash` and `Order.encodedType` are the constant of the contract and its text, and [`TypedData.separator(domain)`](https://ethect.dev/reference/signer/typed-data/#separator) is its `DOMAIN_SEPARATOR()`.
