---
"@ethect/core": patch
---

**`Connection.switchChain` offers its chain to Rabby.** Rabby answers a switch to a chain it does not know with an internal error (`-32603`) that holds the `4902` under `data.originalError`. It was read as an unknown failure, so the chain was never offered to the wallet. `RpcError.reason` now reads the error that is held there, as it did for one that is the `data` itself: the switch adds the chain, and with an id alone it fails with `"UnknownChain"`.

A wallet that rejects with an object that throws when it is read ended the program with a defect. It is an `RpcError` with the reason `InternalError` now.

`TestWallet.profiles.rabby` answers that way too, as read in Rabby v0.94.21.
