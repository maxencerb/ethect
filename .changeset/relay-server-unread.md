---
"@ethect/walletconnect": patch
---

`RelayServer` lets go of a client that does not read its answers, on Effect 4.2.2 too. A write now waits there for a socket that is full, so the answers waited in the memory of the relay, which did not count them. It counts them with those of the socket: 8 MB in all.
