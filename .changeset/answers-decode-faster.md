---
"@ethect/core": patch
---

Answers of a node decode faster. A full block and a transaction take 1.2 times less, a list of 5,000 logs 1.2 times less, a header and the receipts of a block 1.5 times less.

The calls of `callTracer` take 10 times less, and `Eth.simulateV1` gains the same way.

These two now check the hex of an answer as every other method does: its form by default, and each digit inside `Hex.withCheck("strict")`. They read each digit before.
