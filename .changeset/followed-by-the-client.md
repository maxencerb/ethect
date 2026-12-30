---
"@ethect/core": patch
---

An `HttpClient` made with `HttpClient.followRedirects` no longer follows the redirect of a gateway, of the metadata of an avatar, of a queue of Safe or of a beacon node. It went where nobody had checked, with what was meant for that server.

- A redirect of these is refused, or followed by the library to an address it checks, with any client, as the documentation says.
- The node of a `Transport` is as before: a client that you make to follow does follow.
- A client of your own that answers a request by sending another one, to a proxy, is refused by them too. Give the address of the proxy with `HttpClient.mapRequest`.
