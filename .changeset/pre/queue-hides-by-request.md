---
"@ethect/core": patch
---

A failure of `SafeQueue.at` and `SafeQueue.hosted` hides the token of its own request, also when your `HttpClient` adds another one to each request and two are made at the same time. A token that the client added was in the failure whenever the service repeated it.
