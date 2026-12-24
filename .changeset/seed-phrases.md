---
"@ethect/core": minor
---

pr: #102

Seed phrases, at `@ethect/core/mnemonic`: make one, check one, and send from its accounts. `Signer.generatePrivateKey` makes a new key.

```ts
const phrase = yield* Mnemonic.make(yield* Config.Redacted("MNEMONIC"), english);
const Accounts = Mnemonic.signer(phrase, { paths: [Mnemonic.path(0), Mnemonic.path(1)] });
```

See [Seed phrases](https://ethect.dev/guides/seed-phrases/).
