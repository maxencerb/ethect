---
"@ethect/walletconnect": minor
---

`Relay.changes` says where the connection to the relay stands: `Idle`, `Connecting`, `Connected`, or `Away` with `since`, a `DateTime.Utc`, and `error`. A wallet that was offline showed an answer as done while it still waited to go out, and nothing told it so.

```ts
Relay.changes.pipe(
  Stream.runForEach((state) =>
    showOffline(state._tag === "Away" ? state.since : undefined),
  ),
);
```

`WalletConnect.layer` and `Wallet.layer` give their relay too, so there is nothing more to wire. With `onRelay`, give the relay to the program too, with `Layer.provideMerge`. All the tabs of an app have the state of the socket they share. When the browser says that the network is gone, the relay is looked for at once. The stream ends when the relay is closed.

**Breaking:** a type written by hand for one of the two layers has `Relay.Relay` in it too. A `Relay` of your own has `changes` too. One that is always there is `Stream.concat(Stream.succeed({ _tag: "Connected" }), Stream.never)`.
