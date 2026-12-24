---
"@ethect/core": patch
---

**The profiles of `TestWallet` answer as the wallets do when they run.** They were read in the source of each wallet. Each is now compared with its extension, over the same scenarios, and these are corrected:

- Ambire is read at v7.3.2. An account asked about in lowercase is `unsupported` on every chain, where it was refused. A batch runs on the chain it names, a capability it does not have is not read, and a chain the app gave it is `unsupported`.
- MetaMask and Rainbow answer `4001` when the user refuses the upgrade of their account, and not `5750`. MetaMask has `auxiliaryFunds`, and answers `4100` on a chain the app gave it until the app asks for the accounts again. Rainbow batches on no chain the app gave it.
- Rabby refuses to sign or send for another account than the first with `-32602`.

**`TestWallet` has permissions.** `wallet_getPermissions`, `wallet_requestPermissions` and `wallet_revokePermissions` work: an app that gives its permission back is told it has no account, and is refused with `4100` until it asks again. A `wallet_` method it does not have is refused by the wallet, with `4200`, where the request went to the node.
