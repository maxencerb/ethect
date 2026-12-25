---
"@ethect/core": patch
---

Reads at thousands of blocks at once are grouped without comparing each block to every other. 4,000 of them, each at the hash of its block, take 0.06 seconds of the program's time where they took 9. At numbers, 0.03 where they took 0.15
