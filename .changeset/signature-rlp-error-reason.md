---
"@ethect/core": patch
---

A `SignatureError` and an `RlpError` have a `reason`: `Effect.catchReason("SignatureError", "MissingParity", …)` handles the 64 bytes that do not say which account signed, and nothing else. The pages list the reasons [of a signature](https://ethect.dev/reference/signature/#failures) and [of RLP](https://ethect.dev/reference/primitives/rlp/#errors). The messages are the same.

**Breaking:** for a program that makes one by hand.

| Before | Now |
| --- | --- |
| `new Signature.Error({ message })` | `new Signature.Error({ reason: { _tag: "InvalidSignature" }, message })` |
| `new Rlp.Error({ message })` | `new Rlp.Error({ reason: { _tag: "InvalidBytes" }, message })` |
