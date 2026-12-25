---
"@ethect/core": minor
---

**The store of `Call.caching` is Effect's `KeyValueStore`.** One line keeps answers across restarts, in a table, a folder or the storage of the browser:

```ts
Call.caching({ store: KeyValueStore.KeyValueStore }).pipe(
  Layer.provide(KeyValueStore.layerSql()),
);
```

A store of your own, over Redis or Cloudflare KV, is still functions of your own: `get`, `set`, and `remove` for `Call.forget`.

A store has a second to answer. One that hung held the read, and every read that joined it, for ever. A `get` that takes longer is now a miss, and such a `set` is given up. Nothing to change in a store with a time limit of its own.
