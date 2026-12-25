---
"@ethect/core": patch
---

A read that is given up ends its request, with the reader that batches too. A program that stopped waiting for a silent node, with `Effect.timeout` or because it was interrupted, stayed open for up to 30 seconds after its end. A request that others still wait for goes on.
