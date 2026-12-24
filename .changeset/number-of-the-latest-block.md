---
"@ethect/core": patch
---

`Ev.watch`, `Ev.pages` and `Ev.logs` ask for the number of the latest block with `eth_blockNumber`: it was `eth_getBlockByNumber`, which sends the whole block for one number.
