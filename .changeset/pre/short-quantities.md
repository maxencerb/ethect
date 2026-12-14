---
"@ethect/core": patch
---

**A quantity of up to 13 digits is read in one pass over its digits: a block number, an index, a nonce, a timestamp.** It was checked to be hex, then given to `BigInt` or `Number` to read again. 5,000 logs decode in 2.6 ms for 3.4 ms, and a block with its 295 transactions in 0.47 ms for 0.56 ms. A longer quantity, such as an amount in wei, is read as before, and every quantity decodes to the same number: leading zeros and `"0x"` included.
