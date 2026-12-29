---
"@ethect/core": minor
---

**Each wallet of a list says how a person reaches it. Coinbase Wallet with a passkey, and the Safe around the page, have their icon.**

**What breaks**

| Before | Now |
| --- | --- |
| `Wallets.info(wallet)` gave `id`, `name` and `icon` | It gives `kind`, `get` and `host` too, for a wallet that has them |
| Coinbase Wallet with a passkey, and the Safe around the page, had no icon | They have theirs, which needs `img-src data:` in a Content-Security-Policy. `Wallets.map((wallet) => ({ ...wallet, icon: "/mine.svg" }))` puts yours |

**New**

- **[`kind`](https://ethect.dev/reference/wallets/#how-a-person-reaches-a-wallet)** of a wallet is `"extension"`, `"phone"`, `"passkey"` or `"any"`. `Wallets.browser` and `CoinbaseWallet.wallets` say theirs. The host of the page has none.
- **[`get`](https://ethect.dev/reference/wallets/#where-to-get-a-wallet)** is where a person who does not have a wallet gets it: its page in the App Store, in Google Play, or its site.
- **[`CoinbaseWallet.wallets`](https://ethect.dev/reference/coinbase/#wallets)** has the page show a popup that the browser refused. A page that follows [`Connection.waiting`](https://ethect.dev/reference/connection/waiting/) has the button that opens it, and needs no `CoinbaseWallet.blocked`.

An app ships the icons of the wallets that it lists, and no other.
