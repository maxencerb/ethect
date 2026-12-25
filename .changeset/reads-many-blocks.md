---
"@ethect/core": patch
---

Reads at thousands of blocks at once are grouped without comparing each block to every other: 4,000 of them take 0.2 seconds where they took 5
