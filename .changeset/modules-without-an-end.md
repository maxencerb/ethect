---
"@ethect/core": patch
---

`Safe.info` reads 1,000 modules at most, and fails with `NotASafe` for a contract that says it has more. It asked such a contract for the next ones without an end.
