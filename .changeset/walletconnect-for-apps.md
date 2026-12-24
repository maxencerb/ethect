---
"@ethect/walletconnect": minor
---

The first version of `@ethect/walletconnect`: an app shows a code, the wallet on a phone scans it, and signs and sends for the app. It was tried on Reown's relay with Reown's wallet kit 1.2.10, and with no wallet on a real phone yet.

```ts
const program = Effect.gen(function* () {
  const { uri, approval } = yield* WalletConnect.connect();
  showQrCode(uri);
  const session = yield* approval;
  return yield* Signer.signMessage("Hello").pipe(Effect.provide(session.signer));
});

const WalletConnectLive = WalletConnect.layer({
  projectId,
  metadata,
  chains: [mainnet, base],
}).pipe(
  Layer.provide(Wallets.storage),
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
);
```

- `WalletConnect.connect` makes a code, and gives what waits for the wallet. A session is an EIP-1193 provider, with a `signer` for every function of ethect.
- `WalletConnect.wallets` puts WalletConnect in the list of a wallet picker, for `Connection` to connect, and `WalletConnect.code` is the code the page shows meanwhile. The code goes away when the user picks another wallet. While there is a session, the entry of the list has the name and the icon of the wallet on the phone. Its `id` is `WalletConnect.id`.
- `WalletConnect.sessions` has the sessions of earlier visits, from the `KeyValueStore` in context, and that of a page that was closed while the user approved.
- A request that went out is waited for, through a lost connection and a sleep. `Tx.send` fails with a `SignerError` when it is certain that nothing was sent. Otherwise it fails with `Tx.Lost`, and the message says to look in the wallet. `WalletConnect.reasonOf` reads the reason out of the failure of a signer or of `Connection`.
- `Relay`, of `@ethect/walletconnect/relay`, is what carries the messages: `Relay.reown`, `Relay.webSocket` for any other, `Relay.memory`, and `Relay.acrossTabs`, one socket for all the tabs of an app.
