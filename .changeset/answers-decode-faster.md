---
"@ethect/core": patch
---

Answers of a node decode faster. A full block and a transaction take 1.2 times less, a list of 5,000 logs 1.2 times less, a header and the receipts of a block 1.5 times less.

The calls of `callTracer` take 11 times less: a trace of 364 calls goes from 1.6 ms to 0.14 ms. `Eth.simulateV1` gains the same way.
