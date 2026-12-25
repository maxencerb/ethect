---
"@ethect/core": minor
---

**`Call.forget(call)` drops what a read kept.** After a write of your own, the next read of that call asks the node:

```ts
yield* Tx.send(token.approve(spender, amount));
yield* Call.forget(token.allowance(me, spender));
```

It drops the answer in memory, in the store of `Call.caching`, and in what a server sent. A read already on its way when it runs is answered, and not kept.

**`Call.keyOf` is `Call.cacheKey` now.** `Call.key` names a call for a cache of your own, and was easily taken for it: a program that gave it to `Cache.invalidate` compiled, and dropped nothing. Rename it where you use it.
