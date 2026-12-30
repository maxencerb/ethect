---
"@ethect/core": patch
---

`Transport.measured` counts 64 error codes of a node apart for each method, and the rest under `error.code: other`. Each code a node made up was a series of its own, kept for as long as the program lived. The span still says the code that was answered.
