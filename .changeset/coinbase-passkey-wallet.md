---
"@ethect/core": minor
---

pr: #111

Coinbase Wallet with a passkey, at `@ethect/core/coinbase`: a click opens the wallet in a popup, with nothing to install.

```ts
const Coinbase = CoinbaseWallet.layer({ metadata: { name: "My app" }, chains: [base] });
const Sources = Wallets.all(Wallets.browser, CoinbaseWallet.wallets);
```

See [Coinbase Wallet](https://ethect.dev/guides/coinbase-wallet/).

**Breaking:** a wallet that answers 4200 to a deployment gives `TxUnsupported` `"creation"`, and to a transaction with `fields`, `"signing"`. Both were a `SignerError` `"Unknown"`.
