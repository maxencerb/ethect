---
"@ethect/core": patch
---

Typed data with a very long type name is refused at once. A type of 300,000 characters that ends in brackets took half a minute to read, so an app could freeze a wallet that hashes typed data with `TypedData` or `Signer.privateKey`.
