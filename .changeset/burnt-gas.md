---
"@ethect/core": patch
---

A call that fails without reverting is named, with what the node said of it. USDT does so for a transfer above your balance: its contract meets an invalid opcode, which takes all the gas.

- **One call.** `Tx.send`, `Tx.estimate` and `Tx.simulate` fail with `Tx.Reverted`, where they gave the `RpcError` of the node. So does the deployment of a contract that is too large.
- **Several calls.** A node refuses them all when one of them takes the gas of the next. `Tx.send` said "The gas limit of the transaction is too low for it to start", of no call. Now the call that took the gas is looked for, and `Tx.Reverted` has it in `call`. So do `Tx.estimate`, `Tx.simulate` and `Tx.preview`.
- **A Safe.** `Safe.execute` says which call it was too, and what the node said.

The words of the node are in the `cause` of `Tx.Reverted`. See [how calls are simulated](https://ethect.dev/reference/tx/simulate/#behavior).
