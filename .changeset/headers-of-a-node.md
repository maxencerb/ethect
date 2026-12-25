---
"@ethect/core": minor
---

**`Transport.http` takes the `headers` of a node.** They go to that node with each request, and to no other.

```ts
Transport.http(url, { headers: { authorization: Redacted.make(token) } });
```

- No failure, log or span holds a `Redacted`. A plain value is taken out from 8 characters on.
- The user and the password of a URL, `https://user:password@node.example`, are sent as an `Authorization` header. `fetch` refuses such a URL. No failure, log or span holds them.
- A request that fails says why: the message ends with what the system said, without the URL.
- An answer with the id of another request is a `MalformedResponse`. It used to be taken for the answer.
- The requests of names, gateways, `SafeQueue`, `Blob.beacon` and `CoinbaseWallet` each have a span, `GET` or `POST`, with the host and the HTTP status, and never the URL.
