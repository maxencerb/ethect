---
"@ethect/core": patch
---

`Mnemonic.address(xpub, index)` gives the addresses of a seed phrase from its extended public key: a server that hands out deposit addresses then holds no key. `Mnemonic.xprv` and `Mnemonic.xpub` write the extended keys, `Mnemonic.xpubAt` and `Mnemonic.privateKeyAt` go down from one. See [`Mnemonic.address`](https://ethect.dev/reference/mnemonic/address/).

```ts
const address = yield* Mnemonic.address(xpub, index);
```
