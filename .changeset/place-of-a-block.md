---
"@ethect/core": patch
---

`Block.watch`, `Block.at`, `Ev.watch` and a wait read from a block its hash, its parent, its number, its time and its base fee, and nothing else. They read the whole of it, with the hashes of all its transactions, and failed when any other field did not read.
