---
"@ethect/core": minor
---

`Passkey.create({ name, exclude: owners })` makes no second passkey on a device that has one of the account already. It fails with [`Passkey.Exists`](https://ethect.dev/reference/erc4337/passkey/#a-second-device), a new failure of `create` alone.

**Breaking:** a function that writes the failures of `Passkey.create` in its type has one more to name.

```ts
// before
Effect.Effect<Passkey.Credential, Signer.Rejected | Signer.Error, Passkey.Passkey>
// after
Effect.Effect<Passkey.Credential, Passkey.Exists | Signer.Rejected | Signer.Error, Passkey.Passkey>
```
