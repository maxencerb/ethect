---
"@ethect/core": minor
---

A page opened in the browser of a wallet's app connects to that wallet as it loads. `Wallets.browser` marks the wallet as the `host` of the page, and `Connection.reconnect`, which an app already runs once on load, connects it. It asks without a prompt first, and prompts if the wallet knows no account for the page yet.

```ts
// Inside MetaMask, Rainbow, Coinbase Wallet…: that wallet. Elsewhere: the one of the last visit.
runtime.runFork(Connection.reconnect);
```

- `Wallet.host` is set for a page in an app made with React Native, in Coinbase Wallet, and in Trust Wallet on a phone. The last two are listed under their name when they say none.
- `Wallets.map(change)` changes the wallets of a source: to mark another host, or none.
- `Wallet.disconnect` ends what a wallet keeps open for the app, such as a session with a phone. `Connection.disconnect` runs it, for the connected wallet and for one that is still being asked. A `Connection.connect` to the same wallet waits for it to end.
- `Wallet.cancel` gives up what a wallet shows for a connection nobody waits for any more, a popup or a code to scan. `Connection` runs it when a `connect` is interrupted, or when another wallet is picked.
- `Connection.Disconnected` has `left`, the `id` of the wallet the user disconnected, or refused when the page asked by itself. It is stored, and `reconnect` does not connect that wallet again: a click does. `Connection.Connecting` has it too, until the new wallet is connected.
- `Connection.Connected` and `Connection.Reconnecting` have `host: true` when the page runs inside that wallet. It is stored: a page that is open in a tab later does not wait for a wallet that cannot come. A host that does not connect is one warning in the log.
- A host that shows up late, or takes longer than `reconnectTimeout` to answer, is connected when it does, with no click. The state is `disconnected` until then. It stays as it is if the user connected or disconnected a wallet meanwhile.
- `Wallets.storage` is a `KeyValueStore` for the wallets that keep something for the next visit: the `localStorage` of the page, or memory where the browser refuses it.
- `Eip1193.make` gives a provider of your own, from an effect for each request: for a wallet you write, in `Wallets.of`. A `TransportError` is a failure it takes, so a wallet can pass its requests on to a node.
- `Wallets.all` keeps the errors and the requirements of its sources in its type.

Breaking changes:

- **`Connection.reconnect` can prompt**, only inside a wallet. To keep it silent there: `Wallets.browser.pipe(Wallets.map((wallet) => ({ ...wallet, host: false })))`.
- **`Connection.reconnect` acts on a `disconnected` state** when the page has a host. It gave the state back unchanged before.
- **The state after `Connection.disconnect`** is `{ status: "disconnected", left: "io.metamask" }`. It was `{ status: "disconnected" }`. Compare `status`, not the whole object.
- **What is stored after it** is `{"v":1,"left":"io.metamask"}`. It was `{"v":1}`, which is still read.
- **The state of a wallet the page runs inside** has `host: true` too, and so has what is stored.
- **`Connection.disconnect` waits for the wallet's own `disconnect`** when it has one. No wallet of `Wallets.browser` has one.
