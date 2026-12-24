---
"@ethect/core": minor
---

**`Wallets.revoking`** has a wallet forget the page when the user disconnects, so that the next `Connection.connect` asks them again. Without it, an installed wallet keeps the permission it gave, as before.

```ts
const Sources = Wallets.browser.pipe(Wallets.map(Wallets.revoking));
```

`Connection.disconnect` then sends `wallet_revokePermissions({ eth_accounts: {} })`, and gives the wallet one second to answer. The wallet's own `disconnect` runs at the same time. It never fails: a wallet that does not know the request, answers an error or does not answer is disconnected all the same.

**`TestWallet` answers `wallet_getPermissions`, `wallet_requestPermissions` and `wallet_revokePermissions`**, and as Ambire, MetaMask, Rainbow and Rabby do with `like`. They went to the node before. Once a page gave its permission back, `eth_accounts` is empty, a signature is refused with `4100` and `setAccounts` tells the page nothing, until the user approves a connection.
