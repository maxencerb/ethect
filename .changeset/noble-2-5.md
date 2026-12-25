---
"@ethect/core": patch
"@ethect/walletconnect": patch
---

**keccak256 is about 3.5 times faster.** The packages ask for `@noble/hashes ^2.5.1` and `@noble/curves ^2.5.2`, and `@ethect/walletconnect` for `@noble/ciphers ^2.5.0`. Hashing 32 bytes takes 0.5 µs where it took 1.8, and 1 kB takes 3.6 µs where it took 12.9. Every selector, checksummed address, message and transaction hash goes through it. A bundle is the same size, within 20 bytes gzipped.
