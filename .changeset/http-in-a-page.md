---
"@ethect/core": minor
---

pr: #103

`Transport.http` works from a page with a public node. A request carried trace headers, and a browser asks the node whether it takes them: most say no. And no URL is written in a span or a failure any more, since a URL can hold a key. A server may still repeat the key alone: give such a URL as a `Redacted`.

**Breaking:**

- The trace headers are off, and `HttpClient.TracerPropagationEnabled` does not turn them on: `Transport.http(url, { traceHeaders: true })` does. The layer you wrote to turn them off can go.
- The span of a request is `POST`, with the host and the status. It has no `url.full`, `url.path` or `url.query`, and `HttpClient.SpanNameGenerator` does not rename it.
- A failure holds the host in place of the URL, in what the node answered too. The `cause` of a `TransportError` is a plain error: read `cause._tag` or `cause.code`, where you read `cause.request` or tested `instanceof HttpClientError`.
- A URL that is absent, or has no scheme, fails the layer with `TransportUnknownChain`. It failed each request.
- A chain that has a WebSocket on one side of a condition alone, or that you take from a list, no longer says that it gives `Subscriptions`. It compiled, and died where there was none:

```ts
Transport.layer(url ? mainnet.pipe(Transport.webSocket(url)) : mainnet); // no `Subscriptions`
```

See [`Transport.http`](https://ethect.dev/reference/transport/http/).
