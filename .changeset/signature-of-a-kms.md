---
"@ethect/core": minor
---

`Signature.fromDer` reads the signature of a KMS, which answers in DER, and gives the 64 bytes that `Signer.fromSign` takes. Bytes that are no signature in DER fail.

```ts
sign: (digest) => Effect.flatMap(askKms(digest), Signature.fromDer),
```
