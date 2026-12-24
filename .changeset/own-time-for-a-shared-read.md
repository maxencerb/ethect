---
"@ethect/core": minor
---

A cached read keeps its own `Transport.Timeout` and `Transport.Retries` when it joins the same read of somebody else. With 50 ms on the first reader and none on the second, both failed after 50 ms: now the second asks again with its own time.
