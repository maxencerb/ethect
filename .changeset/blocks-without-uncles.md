---
"@ethect/core": patch
---

**The blocks of Celo from before it was a rollup decode.** They have no `sha3Uncles` and no `uncles`, and every read of one failed with a `CodecError`: an indexer that starts at the first block stopped there. So did every block of Somnia, which has no `uncles`.

`uncles` is then `[]`. `sha3Uncles` is absent: its type is now `Hash | undefined`.
