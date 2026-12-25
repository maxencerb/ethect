---
"@ethect/core": minor
---

`Passkey.pick` asks a person who comes back which passkey is theirs. The browser gives its `id`, and your server finds the credential it stored:

```ts
const { id } = yield* Passkey.pick();
const passkey = yield* find(id);
```

A `Passkey.Passkey` service of your own needs the member `pick` too.
