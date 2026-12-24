---
"@ethect/core": minor
---

A batch of a wallet that names its transactions is waited for on the node too. The wait ends when they are in a block, and needs no answer from a wallet on a phone that is closed.

```ts
const pending = yield* Tx.submit(calls);
// { _tag: "Handle", kind: "eip5792", id: "0x…", hashes: ["0x…"], from, chainId }
const receipts = yield* Tx.wait(pending);
```

- `Tx.Handle` has an optional field, `hashes`. `Signer.wallet` fills it from `capabilities.caip345` in the answer of `wallet_sendCalls`, when the hashes are on the chain of the calls. This was read in the source of Uniswap Wallet. Gemini's and Valora's send it too.
- The pending can be waited for after a reload, with any wallet or with one that has forgotten the batch. `Tx.toJson` and `Tx.pendingSchema` write the field, and still read what was stored without it.
- A batch the user sped up in the wallet ends with the receipt of the new transaction. Uniswap Wallet goes on looking for the first hash, and answers that the batch is pending for good: `Tx.wait` did not end.
- A batch that reverted fails with `TxReverted`, and the reason. Uniswap Wallet says it gave up on it, which was a `TxLost`.
- When something else took the nonce, the wallet has 10 seconds to name another transaction. Then the wait fails with `TxLost`: the calls may have been made in that one.

A wallet that names no transaction is waited for as before.
