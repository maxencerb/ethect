---
"@ethect/core": minor
---

pr: #155

A wallet that changed chain can refuse a transaction meant for another one, since `eth_sendTransaction` has the `chainId`.

**Breaking:** such a refusal is a `SignerError` `"ChainMismatch"`, where it was `"Unknown"`. A test that compares the params of `eth_sendTransaction` finds a `chainId`.
