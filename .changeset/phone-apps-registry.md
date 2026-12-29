---
"@ethect/walletconnect": minor
---

**`@ethect/walletconnect/apps` has the phone apps that people use: MetaMask, Rabby, Zerion, Rainbow, Trust Wallet, OKX, Binance, Bitget, and three more.**

```ts
import { popular } from "@ethect/walletconnect/apps";

const wallets = Wallets.all([
  Wallets.browser,
  WalletConnect.apps(popular),
  WalletConnect.wallets,
]);
```

- **[One constant for each app](https://ethect.dev/walletconnect/apps/#the-apps-there-are)**, with its name, its icon, its link and its stores. `popular` is the list of eight, 4 kB compressed. A page that names two ships the icons of two.
- **Each `id` is the one the extension of the wallet announces**, so a user who has the extension sees the wallet once.
