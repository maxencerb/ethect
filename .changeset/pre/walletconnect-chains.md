---
"@ethect/walletconnect": minor
---

**An app says its chains once: `WalletConnect.layer` and `onRelay` take those of `Transport.chains` when they are given none.**

```ts
const Nodes = Transport.chains([mainnet, base].map(Transport.http()));

const WalletConnectLive = WalletConnect.layer({ projectId, metadata }).pipe(
  Layer.provide([Nodes, Wallets.storage, Socket.layerWebSocketConstructorGlobal]),
);
```

**What breaks**

| Before | Now |
| --- | --- |
| `chains` of the `WalletConnect.WalletConnect` service had one chain at least, by its type | It is a `ReadonlyArray`, as `Transport.chains` may be given an empty one |

**New**

- **[`chains` can be left out](https://ethect.dev/walletconnect/#say-your-chains-once)**: a wallet is asked for every chain of the app, in their order. The layer then needs `Transport.Chains`, and says so in its type. With `chains`, nothing changes.
- **An app with no chain** makes no code: `WalletConnect.connect` fails with `WalletConnect.Error`, reason `InvalidOption`.
