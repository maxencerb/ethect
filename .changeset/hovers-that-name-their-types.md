---
"@ethect/core": patch
---

**The hover of a method reads as a person would write it.** It listed every field of what the method takes and returns:

```ts
// before
getCode: (address: `0x${string}` & Brand<"Address">, block?: bigint | "earliest" | "finalized" | "latest" | "pending" | "safe" | { … } | { … } | undefined) => …
// after
getCode: (address: Address, block?: BlockId) => …
getBlockByNumber: (block: NumberOrTag, full: false) => Effect<Block | null, Error, Transport>
getLogs: (filter: Filter) => Effect<readonly Log[], Error, Transport>
```

The wire types of `@ethect/core/rpc` that are objects are now interfaces, but for `Authorization`. TypeScript does not assign an interface to `Record<string, unknown>`: spread the value where you did, as in `{ ...proof }`.
