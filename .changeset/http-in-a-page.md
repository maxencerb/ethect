---
"@ethect/core": minor
---

`Transport.http` works from a page. Effect's HTTP client adds the trace headers `traceparent` and `b3` to a request, and a browser asks the node whether it takes them. The public nodes of Ethereum, Base and Optimism say no, and so does a local anvil: no request left the page. A request now carries its JSON and nothing else.

```ts
// before, in a page
const Client = FetchHttpClient.layer.pipe(
  Layer.provide(Layer.succeed(HttpClient.TracerPropagationEnabled, false)),
);

// after
const Client = FetchHttpClient.layer;
```

**No span and no failure holds a URL.** Each request is a span named `POST`, with the scheme, the host, the port and the status, in place of the one of the HTTP client, which held the URL and its key. The requests of a `Redacted` URL have one too, which says `<redacted>`. A plain URL is written by its host in a failure, where the server or the system repeats the URL or its path.

```ts
// before: The HTTP request to https://rpc.example.com/v2/my-key failed
// after:  The HTTP request to rpc.example.com failed
```

A server that repeats the key alone still shows it: give a URL with a key in it as a `Redacted`.

**What is given for a URL is read when the layer is built.** The types refuse an absent URL as before. Vite types `import.meta.env.VITE_RPC_URL` as `any`: when it is absent or empty, or has no `https://`, the layer of the chain fails with `TransportUnknownChain` and says what to do, before anything is sent. With `Transport.chains`, that is at the first use of the chain. The same holds for `Transport.webSocket`.

**`ECONNREFUSED` is said for `localhost`.** The `cause` of a failure keeps the `code` of the system, and the messages of each address that was tried.

What breaks:

- The trace headers are off by default, and `HttpClient.TracerPropagationEnabled` no longer turns them on for a transport. The parent they name is still the span of the request.

  ```ts
  // before
  Transport.http("http://10.0.0.7:8545");
  // after
  Transport.http("http://10.0.0.7:8545", { traceHeaders: true });
  ```

- The span of a request has no `url.full`, `url.path` or `url.query`, and none of the headers. Its name is always `POST`: `HttpClient.SpanNameGenerator` does not change it.
- The `cause` of a `TransportError` over a plain URL is a plain error with the tag, the `code` and the message of the one that was met, as it is over a `Redacted` URL. A program that read `cause.request`, or tested `cause instanceof HttpClientError`, reads `reason`, `cause._tag` or `cause.code`.
- A body, a message or the `data` of a node's error that repeats the URL or its path holds the host in its place. Bytes in hex, as those of a revert, are left as they are.
- A URL that is absent, or that has no scheme, fails the layer with `TransportUnknownChain`. It failed each request with a `TransportError`, or, in a page, was sent to the site of the page.
- `Transport.layer` and `Transport.bare` of a condition give what both of its sides give. `url ? mainnet.pipe(Transport.webSocket(url)) : mainnet` no longer says that it gives `Subscriptions`: a program that subscribed over it compiled, and died where there was no URL. `Transport.Provides` follows. A transport made of several is described by `Transport.ProvidesSome`.
