---
"@ethect/core": minor
---

**`Signer.signTransaction` looks before it signs, as `Tx.submit` does.** It signed a token transfer to an address with no contract without a word: the transaction would have succeeded and moved nothing. It now fails with `Tx.NoContract`. A call that would revert fails with `Tx.Reverted`, which holds the error its function declares, in the place of the node's `RpcError`. To sign a call to a contract that is not there yet, give its bytes: `Call.encode(call)`.

What breaks: a program that caught `RpcError` `ExecutionReverted` of `Signer.signTransaction` catches `TxReverted`. It asks one `eth_getCode` more, once per contract.
