---
"@ethect/core": patch
---

Typed data in which one object is in many places no longer freezes the page or the server that hashes it. Such an object is hashed once for each type it has. One that contains itself is refused at once, where it was followed down each of 2^64 ways. A wallet takes the data as text, where each place is written out: past a million values, it fails before the wallet is asked.
