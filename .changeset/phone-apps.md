---
"@ethect/walletconnect": minor
---

**`WalletConnect.apps` lists the apps of phones by their names, each as a wallet of its own.**

**What breaks**

| Before | Now |
| --- | --- |
| A `WalletConnect.WalletConnect` service of your own had `code` | It has `codes` too: every code that waits for a wallet, the latest last |

**New**

- **[`WalletConnect.apps(apps)`](https://ethect.dev/walletconnect/apps/)** is a source of wallets, for `Wallets.all`. Each app has its own code, its own session, and its own `cancel` and `disconnect`. A page that is loaded again finds the app that was picked.

  ```ts
  const example: WalletConnect.App = {
    id: "com.example.wallet",
    name: "Example Wallet",
    icon: "/wallets/example.svg",
    link: "https://wallet.example",
  };

  const wallets = Wallets.all([
    Wallets.browser,
    WalletConnect.apps([example]),
    WalletConnect.wallets,
  ]);
  ```

- **[`shows`](https://ethect.dev/walletconnect/apps/#what-the-page-shows)** of each one is what the page has to draw: the code, with the link that opens the app on it. While a request waits on the phone, it is the link that opens the app on that request.
- **[`WalletConnect.connect({ app })`](https://ethect.dev/walletconnect/connect/#parameters)** makes a code for an app. `app` of a code and of a session is the app it was made for. A session of an earlier version has none, and stays with `WalletConnect.wallets`.
