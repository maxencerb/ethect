---
"@ethect/core": minor
---

**`Eth.getBlockByNumber("latest")` compiles.** `full` of `Eth.getBlockByNumber` and `Eth.getBlockByHash` may be left out: the block has the hashes of its transactions, and the node is sent `false`.

```ts
// before
const block = yield* Eth.getBlockByNumber("latest", false);
// after
const block = yield* Eth.getBlockByNumber("latest");
```

A value typed `boolean | undefined` is taken too, and gives either shape.
