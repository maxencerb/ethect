---
"@ethect/core": patch
---

Typed data with a value that contains itself in two places is refused at once. It was followed down each of 2^64 ways, and froze the page or the server that hashed it. A list of 1,000 structs is hashed about a tenth faster.
