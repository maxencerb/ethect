---
"@ethect/core": patch
---

A failure of `SafeQueue.at` and `SafeQueue.hosted` hides the token of its own request. With an `HttpClient` that adds another token to each request, two requests at the same time could leave the token of the first one in its failure, when the service repeated it.
