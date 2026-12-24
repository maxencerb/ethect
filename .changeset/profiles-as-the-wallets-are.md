---
"@ethect/core": patch
---

**The profiles of `TestWallet` answer as the wallets do when they run.** Each is now compared with the wallet's extension, over the same scenarios. A test on a profile may see another answer:

| Profile | Request | Before | Now |
| --- | --- | --- | --- |
| `metamask`, `rainbow` | a batch, when the user refuses the upgrade of their account | `5750` | `4001` |
| `metamask` | signing or sending on a chain the app added | signed | `4100`, until `wallet_requestPermissions` |
| `metamask` | `wallet_getCapabilities` | `atomic` | `atomic` and `auxiliaryFunds` |
| `rainbow`, `ambire` | `wallet_getCapabilities`, for a chain the app added | as for any chain | `unsupported` |
| `rabby` | signing or sending for another account than the first | signed when it holds it, or `4100` | `-32602` |
| `ambire` | `wallet_getCapabilities`, for an account in lowercase | `-32602` | `unsupported` on every chain |
| `ambire` | a batch with a capability it does not have | `5700` | sent |
| each of them | `eth_signTypedData_v4`, for another chain than the one it is on | signed | refused: `-32603` for `metamask`, `-32602` for `rabby`, `-32600` for `rainbow` and `ambire` |

Ambire is read at v7.3.2, and runs a batch on the chain the batch names.

**`TestWallet` has permissions.** `wallet_getPermissions`, `wallet_requestPermissions` and `wallet_revokePermissions` work. An app that gives its permission back has no account, and is refused with `4100` until it asks again. A `wallet_` method the wallet does not have is refused by the wallet, with `4200`. It went to the node before.
