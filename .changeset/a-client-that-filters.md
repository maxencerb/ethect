---
"@ethect/core": patch
---

**A revert is still a revert with `HttpClient.filterStatusOk`.** Some nodes send a revert with HTTP status 500. With a client that keeps the answers of 2xx alone, it became "the HTTP request failed", and the read was asked four times.

What a server says with an error status is now read whatever the client: the reason of a revert, a 429 and its `Retry-After`, the 404 of a `SafeQueue`.
