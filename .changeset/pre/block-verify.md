---
"@ethect/core": patch
---

`Block.verify(untrusted, hash)` of `@ethect/core/rpc` checks that the fields of a block give a hash you trust, and gives those fields back. With `Proof.verify`, a balance from any node is checked down from a block hash. See [the check of a block](https://ethect.dev/rpc/types/block/#verify).
