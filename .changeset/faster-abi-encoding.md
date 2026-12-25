---
"@ethect/core": patch
---

ABI encoding is faster. The bytes are the same.

- Where the engine reads hex itself, as Node 26 does, `bytes` of 5 kB and more take about a tenth of the time, and arrays of structs about two thirds.
- Elsewhere, as on Node 24, both take 3 to 20 % less.
