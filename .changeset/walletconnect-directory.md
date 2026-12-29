---
"@ethect/walletconnect": minor
---

**A wallet picker can have every wallet of WalletConnect's directory: `WalletConnect.directory()`.**

```ts
const Sources = Wallets.all([
  Wallets.browser,
  WalletConnect.apps(popular),
  WalletConnect.wallets,
  WalletConnect.directory(),
]);

// a click on "All wallets"
const showAll = Wallets.more;
```

**What breaks**

| Before | Now |
| --- | --- |
| A `WalletConnect.WalletConnect` service of your own had no `picked` | It needs one: the apps that have a session, or a code that waits |

**New**

- **[`WalletConnect.directory()`](https://ethect.dev/walletconnect/directory/)** lists hundreds of wallets, each with a code and a session of its own, as those of `WalletConnect.apps`. They are loaded when `Wallets.more` runs. The next visit has the wallet that was picked, with nothing loaded. It needs an `HttpClient`.
- **`WalletConnect.Project`** has the id of your project at Reown. `WalletConnect.layer` gives it. No failure, log or span shows it.
