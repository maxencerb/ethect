---
"@ethect/core": minor
---

`Address.fromPublicKey` gives the address of a public key, such as the one of a key in a KMS. A key of another curve fails.

```ts
const address = yield* Address.fromPublicKey(publicKey); // 65 bytes: 04, then the two coordinates
```
