---
"@ethect/core": minor
---

pr: #136

`Tx.preview` says what calls give an account, what they take, and what others may take afterwards, to show before the user signs.

```ts
const { changes, approvals, unread } = yield* Tx.preview([approve, deposit], { from: me });
```

See [`Tx.preview`](https://ethect.dev/reference/tx/preview/).
