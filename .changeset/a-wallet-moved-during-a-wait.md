---
"@ethect/core": patch
---

A wait stays on the chain of what it asks about when the user moves the wallet it reads through. With a wallet given for no chain (`Eip1193.layer`, `Eip1193.bare`), `Tx.wait` went on with the nonce that the account has on the next chain. It failed with `TxDropped`, or with a `TxLost` that named a transaction of that chain, while the payment could still be mined: a program that then sent it again paid twice. The status of a Safe's transaction and of a smart account's operation could be wrong in the same way. They now fail with a `TransportError`, reason `WrongChain`, which says nothing of the payment: wait again once the wallet is back. A wallet given to a chain, `mainnet.pipe(Transport.eip1193(provider))`, never had the fault.
