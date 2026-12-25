---
"@ethect/core": minor
---

**`Transport.http` asks a node with the `fetch` of the platform, and needs nothing.** A program that reads over HTTP is smaller, as Effect's HTTP client is no longer in it.

```ts
// before
const Node = Transport.layer(mainnet).pipe(Layer.provide(FetchHttpClient.layer));

// after
const Node = Transport.layer(mainnet);
```

- `headers` adds headers to each request: `Transport.http(url, { headers: { authorization: Redacted.make(token) } })`. No failure, log or span holds a `Redacted`. A plain value is taken out from 8 characters on.
- The user and the password of a URL, `https://user:password@node.example`, are sent as an `Authorization` header. `fetch` refuses such a URL. No failure, log or span holds them.
- A request that fails says why: the message ends with what `fetch` said, without the URL.
- An answer with the id of another request is a `MalformedResponse`. It used to be taken for the answer.

What breaks:

- **An `HttpClient` given with `Layer.provide` is not asked any more.** The program compiles, and its requests go through `fetch`. A program whose client adds a header, a proxy or a log writes `Transport.httpClient(url)` in place of `Transport.http(url)`.
- A test that fakes the `HttpClient` gives a fake `fetch`: `Layer.succeed(FetchHttpClient.Fetch)(fake)`. `FetchHttpClient.Fetch` and `FetchHttpClient.RequestInit` are read as before.
- The type is `Connector<never>`: a type of your own that names `HttpClient` as what a transport needs leaves it out.
