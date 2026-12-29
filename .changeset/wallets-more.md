---
"@ethect/core": minor
---

**A source of wallets may have hundreds of them, and load them only when the user asks: `Wallets.more`.**

```ts
// a click on "All wallets"
const showAll = Wallets.more.pipe(Effect.catch(({ message }) => Effect.log(message)));
```

**New**

- **[`Wallets.more`](https://ethect.dev/reference/wallets/#more)** loads the wallets that the list does not have yet, and `Wallets.changes` says the longer list. For a list that is whole it does nothing. It fails with `Wallets.Error`, whose reason is `Unreachable` or `Unexpected`, and can be run again.
- **[A source of your own](https://ethect.dev/reference/wallets/#a-source-of-your-own)** has a `more` when its list is long. In `Wallets.all`, each source loads its own at the same time, and one that cannot be reached stops no other.
