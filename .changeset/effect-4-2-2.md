---
"@ethect/core": patch
"@ethect/walletconnect": patch
---

**The peer dependency now asks for `effect ^4.2.2`: the packages are built, tested and documented on Effect 4.2.2.** No source file needed a change.

- An answer dropped with `Cache.invalidate` on the memory `Call.cacheOf` gives stays dropped, also when a fresh read of it was on its way. That read used to put an answer back: Effect fixed `Cache.refresh`.
- A bundle is a little larger, by what Effect 4.2.2 adds to its runtime: 0.9 kB gzipped for a program that sends an ERC-20 transfer, 0.2 kB for one that only signs a message.
