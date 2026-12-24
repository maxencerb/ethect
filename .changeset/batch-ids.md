---
"@ethect/core": patch
---

The id of a batch sent through `Signer.wallet` comes from `globalThis.crypto`, as a key does, and no longer from Effect's `Random`. A test that fixed the id with `Random.withSeed` gives an `id` in the options of `Tx.submit`, or provides the `WebCrypto` reference.
