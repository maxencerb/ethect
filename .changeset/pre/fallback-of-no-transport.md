---
"@ethect/core": patch
---

`Transport.fallback` and `Transport.weighted` with an empty list, as one read from a configuration
may be, fail each request with a `TransportError` that says so. They died with a `TypeError`.
