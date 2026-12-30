---
"@ethect/core": patch
---

`SafeQueue.at` takes a URL with a user and a password, `https://user:password@queue.example.com`. They are sent as the `Authorization` header, as `Transport.http` does, and are in no failure, log or span. Before, `fetch` refused such a URL.

An address with no scheme, such as `queue.example.com`, is refused before anything is asked, in a page too: a page took it for a path of its own site.
