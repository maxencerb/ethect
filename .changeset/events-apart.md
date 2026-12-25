---
"@ethect/core": patch
---

`Ev.watch` and `Block.watch` over a transport that is read one way and pushes another, such as `Transport.fallback([http, webSocket])`, no longer go silent when a read finds the node unreachable while the socket stays open. They read it again after a pause: before, they waited for a new connection, and gave nothing until one came.
