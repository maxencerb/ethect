---
"@ethect/core": minor
---

**Breaking:** typed data is refused when its `types` declare an `EIP712Domain` that leaves out a field of `domain`, as it was already when nothing declares the field. A `chainId` or a `verifyingContract` that you read in the domain is signed, or nothing is. See [`Signer.signTypedData`](https://ethect.dev/reference/signer/sign-typed-data/).
