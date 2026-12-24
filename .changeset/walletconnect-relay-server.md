---
"@ethect/walletconnect": minor
---

`@ethect/walletconnect/server`: a relay to run yourself, for tests, for development with no network, and for an app and a wallet that are both yours. `RelayServer.layer()` is a route of an `HttpRouter`, and asks for no project id.

```ts
const Server = HttpRouter.serve(RelayServer.layer()).pipe(
  Layer.provide(NodeHttpServer.layer(createServer, { port: 8787 })),
);
```

- The official SDK works on it: `@walletconnect/universal-provider` 2.21.8 and `@reown/walletkit` 1.2.10, with `relayUrl`.
- `allow` says who may connect, and `limits` what one client can take. It cannot read a message.
- What waits is in memory: a restart forgets it, and the clients come back by themselves.

The wallets people have, such as MetaMask and Rainbow, stay on Reown's relay: a code cannot send them to another one.
