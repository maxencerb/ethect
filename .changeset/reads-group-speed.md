---
"@ethect/core": patch
---

A hundred reads in a multicall take 40% less of the program's time, a thousand as well: each call is told from the others once, and the bytes the library wrote are not checked again
