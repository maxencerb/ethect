---
"@ethect/walletconnect": minor
---

**The WalletConnect entry of a list has an icon, a `kind`, and says what your page shows for it.**

**What breaks**

| Before | Now |
| --- | --- |
| `WalletConnect.wallets` had no `icon` with no session, and took yours from `Wallets.map((wallet) => ({ icon, ...wallet }))` | It has the icon of WalletConnect. For yours: `Wallets.map((wallet) => (wallet.name === "WalletConnect" ? { ...wallet, icon } : wallet))` |
| A page with a Content-Security-Policy had no `data:` image from it | The icon needs `img-src data:` |

**New**

- **[`shows`](https://ethect.dev/walletconnect/wallets/#what-the-page-shows)** has the code while the entry connects. While a request waits on the phone, it has the link that opens the wallet on that request, if the wallet gave one that is safe.
- **`kind` is `"any"`**, for a list that tells it from a wallet with a name.
