---
"@ethect/core": patch
---

**Decoding what a node answers is 8 to 16% faster: the checks of `Hex`, `Hash`, `Address` and `Quantity` say the test they run, and a quantity how it is read with no Effect made.** The decoder of a method's answer calls those in place of Schema's filter and getter: 5,000 logs decode in 4.9 ms for 5.4 ms, a block with its 295 transactions in 0.80 ms for 0.91 ms, and one transaction in 1.9 µs for 2.3 µs. Schema still runs the filter and the getter themselves, so every value is the same and errors read as before.
