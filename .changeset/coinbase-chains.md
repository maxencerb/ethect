---
"@ethect/core": minor
---

**An app says its chains once: `CoinbaseWallet.layer` and `onPopup` take those of `Transport.chains` when they are given none.**

```ts
const Coinbase = CoinbaseWallet.layer({ metadata: { name: "Test dapp" } });

const App = Connection.page({ wallets: CoinbaseWallet.wallets }).pipe(
  Layer.provideMerge(Coinbase),
  Layer.provideMerge(Transport.chains([base, mainnet].map(Transport.http()))),
  Layer.provide([FetchHttpClient.layer, Wallets.storage]),
);
```

**New**

- **[`chains` can be left out](https://ethect.dev/reference/coinbase/#say-your-chains-once)**: the wallet is told of every chain of the app, in their order, and the account starts on the first one. The layer then needs `Transport.Chains`, and says so in its type. With `chains`, nothing changes.
