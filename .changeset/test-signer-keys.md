---
"@ethect/core": minor
---

**`TestSigner.keys` are the private keys of `TestSigner.accounts`**, each a `Redacted`. A test of a program that signs with a key no longer copies 64 digits.

```ts
// before
const Key = Signer.privateKey(Redacted.make("0xac09…ff80"));

// after
const Key = Signer.privateKey(TestSigner.keys[0]);
```
