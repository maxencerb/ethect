---
"@ethect/core": minor
---

pr: #140

`Keystore.decrypt` opens a private key that geth, Foundry or ethers keeps in a file with a password. See [`Keystore`](https://ethect.dev/reference/keystore/).

```ts
const Deployer = Signer.privateKey(yield* Keystore.decrypt(file, password));
```
