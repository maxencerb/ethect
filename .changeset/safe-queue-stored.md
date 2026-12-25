---
"@ethect/core": minor
---

**`SafeQueue.stored` keeps the transactions of a Safe in a store of the program**, Effect's
`KeyValueStore`: a table of your database, a folder, the storage of a page. Nobody else sees the
proposals.

```ts
const Queue = SafeQueue.stored.pipe(
  Layer.provide(KeyValueStore.layerSql({ table: "safe_queue" })),
);
```

It has a row for each signature: two owners who sign at the same moment both keep theirs. A row that
cannot be read hides no other payment, and is written again when its transaction is proposed again.
