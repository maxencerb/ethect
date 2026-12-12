---
"@ethect/core": patch
---

Answers decode faster, to the same values with their keys in the same order. A block of 295 full transactions decodes in 1.2 ms instead of 4.1, one EIP-7702 transaction in 14 µs instead of 57, 5,000 logs in 9.1 ms instead of 10.9.

- `Transaction.schema` starts with a copy of each named type whose `type` is its literal on the wire (`"0x2"`), by which Effect's union goes straight to the one member: a transaction no longer decodes as each type before it. A type written with padding (`"0x02"`), no type and a type with no name are read by the six members as before. A transaction of a named type that fails is told what its copy says first, then what the six say, as before.
- `Hex.schema`, `Hex.sized`, `Address.wireSchema` and `Quantity.schema` each check once. A value that fails decoding is told what it was told before, but with `errors: "all"` a string that does not start with `0x` gets one line less, the `Expected <filter>` of a check that went away. Encoding hex that starts with `0X` is told `Expected a 0x-prefixed hex string` instead of `Expected <filter>`. With `disableChecks`, `Quantity.schema` still reads hex only: `"12"` was read as 12, and `"0xzz"` was a defect.
- `Address.make`, `Address.isAddress` and `Address.checksum` read an address in one pass, and a checksum is built from bytes: about a third faster where the checksum is not kept yet.
- `Hex.concat` joins in a loop, and `Hex.toBytes` reads up to 64 bytes in place.
