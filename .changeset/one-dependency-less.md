---
"@ethect/walletconnect": patch
---

`@noble/ciphers` is no longer a dependency: the messages are sealed with the ChaCha20-Poly1305 of `effect/crypto`. An app is 0.4 kB smaller.
