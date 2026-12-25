---
"@ethect/core": patch
---

**The log says that the node of a socket is away.** A subscription on a wrong `wss://` URL waited for
ever, and nothing was printed. There is one warning for each outage now, over a WebSocket or IPC, and
a line for its end:

```text
WARN: rpc.example.com cannot be reached, and the platform does not say why: the node is down, the URL is wrong, or the server refuses it (HTTP 401, 429). It is tried again, and subscriptions wait
INFO: rpc.example.com is connected, after 37s
```

Nothing else changes: it is tried again as before, and a `Redacted` URL is never in the log.
