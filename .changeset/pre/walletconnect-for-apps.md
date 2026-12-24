---
"@ethect/walletconnect": minor
---

pr: #113

The first version of `@ethect/walletconnect`: an app shows a code, the wallet on a phone scans it, and signs and sends for the app.

```ts
const WalletConnectLive = WalletConnect.layer({ projectId, metadata, chains: [mainnet, base] }).pipe(
  Layer.provide([Wallets.storage, Socket.layerWebSocketConstructorGlobal]),
);
const Sources = Wallets.all(Wallets.browser, WalletConnect.wallets);
```

See [WalletConnect](https://ethect.dev/guides/walletconnect/).
