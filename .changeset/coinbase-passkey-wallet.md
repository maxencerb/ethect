---
"@ethect/core": minor
---

Coinbase Wallet with a passkey, at `@ethect/core/coinbase`: the wallet at `keys.coinbase.com`, not the extension and not the phone app. There is nothing to install: a click opens the wallet in a popup, the user signs there with a passkey, and the app holds no key. It is listed with the wallets of the browser, as "Coinbase Wallet (passkey)", and `Connection`, `Signer` and `Tx` use it as any other.

```ts
const Coinbase = CoinbaseWallet.layer({
  metadata: { name: "Test dapp", icons: ["https://example.com/icon.png"] },
  chains: [base],
}).pipe(Layer.provide(Wallets.storage));

const Sources = Wallets.all(Wallets.browser, CoinbaseWallet.wallets).pipe(
  Layer.provideMerge(Coinbase),
);
```

- `CoinbaseWallet.blocked` gives the request whose popup the browser refused, for a button that opens it.
- `CoinbaseWallet.id` is the `id` of this wallet in a list.
- `CoinbaseWallet.provider` is the EIP-1193 provider alone.
- A connection the user gives up, by picking another wallet, closes the popup. So does a sign-in given up at its signature. A transaction that waits in the same popup keeps it open.
- A popup that closes once the wallet was asked for a payment gives `Tx.Lost`: the user may have approved it. Closed on a connection or a signature, it is `SignerRejected`.
- Its tests run against a popup of ours, not against the real wallet: try it with a real account before you ship.
- `Popup` is how the page opens a window. `CoinbaseWallet.onPopup` takes another one.
- `TestCoinbase`, at `@ethect/core/testing`, plays the wallet over a local node: no browser, no network. The nodes it names are the URLs of the chains it is given. It signs in as it connects, for `Siwe.connect`.

Breaking changes:

- **`TxUnsupported` has one more `reason`, `"creation"`.** `Signer.wallet` fails with it when a wallet answers 4200 to a call without `to`. It was `SignerError` `"Unknown"`.
- **A wallet that answers 4200 to a transaction with `fields` set** now gives `TxUnsupported` `"signing"`. It was `SignerError` `"Unknown"`.
