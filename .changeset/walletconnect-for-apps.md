---
"@ethect/walletconnect": minor
---

The first version of `@ethect/walletconnect`: an app shows a code, the wallet of a phone scans it, and signs and sends for the app. It is written from the specifications, with no part of the WalletConnect SDK in it.

```ts
const program = Effect.gen(function* () {
  const { uri, approval } = yield* WalletConnect.connect({ chains: [mainnet, base] });
  showQrCode(uri);
  const session = yield* approval;
  return yield* Signer.signMessage("Hello").pipe(Effect.provide(session.signer));
});

const App = WalletConnect.layer({ projectId, metadata }).pipe(
  Layer.provide(KeyValueStore.layerStorage(() => localStorage)),
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
);
```

- `WalletConnect.connect` makes a code, and gives what waits for the wallet. A session is an EIP-1193 provider, with a `signer` for every function of ethect.
- `WalletConnect.wallets` puts WalletConnect in the list of a wallet picker, for `Connection` to connect, and `WalletConnect.pairing` is the code the page shows meanwhile.
- `WalletConnect.sessions` has the sessions of earlier visits, from the `KeyValueStore` in context.
- `Relay`, of `@ethect/walletconnect/relay`, is what carries the messages: `Relay.reown`, `Relay.webSocket` for any other, `Relay.memory`, and `Relay.acrossTabs`, one socket for all the tabs of an app.
