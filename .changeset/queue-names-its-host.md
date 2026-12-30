---
"@ethect/core": patch
---

A failure of `SafeQueue.at(url)` names the service by its host, as a transport does, where the service repeats the address it was asked at. An address that is none is not repeated. An API key of `SafeQueue.hosted` that is repeated is `<redacted:authorization>` in the message, as any other header. See [`SafeQueue`](https://ethect.dev/reference/safe/queue/).
