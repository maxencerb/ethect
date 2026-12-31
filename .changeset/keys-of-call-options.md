---
"@ethect/core": minor
---

**Breaking:** `Call.all` takes no option that it does not know, in options kept in a variable too. `blockNumber`, the word of viem, compiled there beside a key such as `batch`, and the calls were read at the latest block. So it is for `Call.forget` and `Call.cacheKey`.

```ts
// before: compiled, and read the latest block
const atStart = { batch: false, blockNumber: 0n };
yield* Call.all(calls, atStart);
// after: the compiler says "`blockNumber` is no option of Call.all: give `block`"
const atStart = { batch: false, block: 0n };
yield* Call.all(calls, atStart);
```

Options of your own that hold more than those of a read are taken apart first: `const { label, ...read } = options`.
