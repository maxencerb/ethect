---
"@ethect/core": minor
---

**`Signer.signTransaction` looks before it signs, as `Tx.submit` does.** It signed a token transfer to an address with no contract without a word: the transaction would have succeeded and moved nothing. It now fails with `Tx.NoContract`. A call that would revert fails with `Tx.Reverted`, which holds the error its function declares, in the place of the node's `RpcError`. When an earlier transaction of a bundle deploys the contract, say `deployedLater: true`, as for `Signer.signAuthorization`.

With every field set, a call of a function asks for its contract too, once per contract. `Call.encode(call)` asks nothing.

What breaks:

- Three failures are new in its type: `Tx.NoContract`, `Tx.Reverted`, and what a type of your own in the call fails with (`Abi.mapOrFail`). A function that writes its return type out no longer compiles until it names them.
- A program that caught `RpcError` `ExecutionReverted` catches `TxReverted`.
- In a bundle, a call to a contract that an earlier transaction deploys is refused, and so is `Tx.delegate` to one. Say `deployedLater: true`.
