---
"@ethect/core": minor
---

**`Siwe.parse` and `Siwe.verify` refuse a message whose address is not in its EIP-55 form.** EIP-4361 asks for that form. A wallet that does not know such a text as a sign-in does not warn its user on another site. The failure is `SiweMalformed`, with the field `address` and the address as it has to be written.

`Siwe.make`, `Siwe.signIn` and `Siwe.connect` write it, whichever form they are given. A page that writes its text by hand does it as below.

```ts
// before
const text = `app.example.com wants you to sign in with your Ethereum account:\n${address}…`;
// after
const text = `app.example.com wants you to sign in with your Ethereum account:\n${Address.checksum(address)}…`;
```
