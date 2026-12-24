---
"@ethect/core": minor
---

`Transport.http` works from a page. Effect's HTTP client adds the trace headers `traceparent` and `b3` to a request, and a browser asks the node whether it takes them. Most nodes say no, the public ones of Ethereum, Base and Optimism and a local anvil among them, so no request left the page. A request now carries its JSON and nothing else.

```ts
// before, in a page
const Client = FetchHttpClient.layer.pipe(
  Layer.provide(Layer.succeed(HttpClient.TracerPropagationEnabled, false)),
);

// after
const Client = FetchHttpClient.layer;
```

For a node of your own that records traces, `Transport.http(url, { traceHeaders: true })` sends the trace of each call, over a secret URL too.

**A URL that is absent says what to write.** The types refuse it as before. Vite types `import.meta.env.VITE_RPC_URL` as `any`: when it is absent or empty, the layer of the chain fails with `TransportUnknownChain` and the line to write, `url ? chain.pipe(Transport.http(url)) : chain`. The same holds for `Transport.webSocket`.

**A plain URL is written by its host in a failure.** Most keys are in the path of a URL, and a page showed them in an error message.

```ts
// before: The HTTP request to https://rpc.example.com/v2/my-key failed
// after:  The HTTP request to rpc.example.com failed
```

What breaks:

- The trace headers are off by default, and `HttpClient.TracerPropagationEnabled` no longer turns them on for a transport. Write `{ traceHeaders: true }`. The parent they name is the span of the call, such as `eth_call`, where it was the span of the HTTP client.
- The `cause` of a `TransportError` over a plain URL is a plain error with the tag and the message of the one that was met, as it is over a `Redacted` URL. A program that read `cause.request`, or tested `cause instanceof HttpClientError`, reads `reason` or `cause._tag`.
- A body or a message of the node that repeats the URL or its path holds the host in its place.
- A URL that cannot be read is named `an invalid URL`.
- The span of the HTTP client still holds a plain URL whole: a URL with a key in it stays a `Redacted`.
