---
"@ethect/core": minor
"@ethect/walletconnect": minor
---

**Nothing else asks for an `HttpClient` or a `WebSocketConstructor`.** `Ens.layer`, `Call.ccipRead`, `SafeQueue.hosted`, `Blob.beacon`, `CoinbaseWallet.layer`, `TestCoinbase`, `WalletConnect.layer`, `Wallet.layer` and `Relay.webSocket` use the `fetch` and the `WebSocket` of the platform.

```ts
// before
const Live = WalletConnect.layer(options).pipe(
  Layer.provide(Wallets.storage),
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
);

// after
const Live = WalletConnect.layer(options).pipe(Layer.provide(Wallets.storage));
```

- Their requests each have a span, `GET` or `POST`, with the host and the HTTP status, and never the URL.
- The limits of the servers a contract or a record names are the same: 10 MiB, 30 seconds, 256 requests, no cookie and no redirect.

What breaks:

- **A client or a constructor given to these layers is not asked any more.** Give a `fetch` in `FetchHttpClient.Fetch`, and a constructor in `Transport.WebSocketConstructor`.
- A header for a queue service of your own is an option: `SafeQueue.at(url, { headers })`.
