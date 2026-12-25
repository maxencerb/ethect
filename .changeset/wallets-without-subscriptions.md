---
"@ethect/core": patch
---

A wallet signer and a connection no longer bring the code of subscriptions, which they never use. A page that signs a user in with their wallet ships about 8 kB less, compressed.
