---
"@ethect/core": minor
---

**`Transport.httpClient` asks a node with the `HttpClient` of the program, and `Transport.webSocket` opens the `WebSocket` of the platform.**

`Transport.httpClient(url, options)` has every option of `Transport.http`, and is the one transport that needs an `HttpClient`. A program that does not name it ships none.

```ts
const Node = Transport.layer(mainnet.pipe(Transport.httpClient(url))).pipe(
  Layer.provide(NodeHttpClient.layerUndici),
);
```

`Transport.webSocket(url)` needs nothing.

```ts
// before
const Node = Transport.layer(mainnet.pipe(Transport.webSocket(url))).pipe(
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
);

// after
const Node = Transport.layer(mainnet.pipe(Transport.webSocket(url)));
```

What breaks:

- **The service `Socket.WebSocketConstructor` is not asked any more.** Another constructor is given in the reference `Transport.WebSocketConstructor`: `Layer.succeed(Transport.WebSocketConstructor)((url) => new WS(url))`. A layer of Effect goes in it with `Layer.effect(Transport.WebSocketConstructor)(Socket.WebSocketConstructor)`.
