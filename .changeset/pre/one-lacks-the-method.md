---
"@ethect/core": patch
---

`Transport.fallback` and `Transport.weighted` say why no node answered when one of them does not have the method. With your node down for a moment and a second one without `eth_getProof`, a proof failed with "the method does not exist", and was not asked again. It is asked again now, and when it still fails, it fails with what your node said.
