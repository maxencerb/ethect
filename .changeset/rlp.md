---
"@ethect/core": minor
---

`Rlp.encode` and `Rlp.decode` write and read RLP, the encoding of block headers, transactions and state proofs, in hex. See [Rlp](https://ethect.dev/reference/primitives/rlp/).

```ts
const fields = yield* Rlp.decode(yield* Debug.getRawHeader("latest"));
```
