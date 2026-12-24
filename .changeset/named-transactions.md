---
"@ethect/core": minor
---

A batch of a wallet that names its transactions is waited for on your node too. The first to know ends the wait, so a wallet on a closed phone does not hold it up.

```ts
const pending = yield* Tx.submit(calls);
// { _tag: "Handle", kind: "eip5792", id: "0x…", hashes: ["0x…"], from, chainId }
const receipts = yield* Tx.wait(pending);
```

- `Tx.Handle` has an optional field, `hashes`. `Signer.wallet` fills it from `capabilities.caip345` in the answer of `wallet_sendCalls`, when the hashes are on the chain of the calls. This was read in the source of Uniswap Wallet, which names none for a batch somebody else pays for. The one of Gemini, and the `wallet-stack` package that Valora depends on, send it too.
- The pending can be waited for after a reload, with any wallet or with one that has forgotten the batch. `Tx.toJson` and `Tx.pendingSchema` write the field, and still read what was stored without it.
- Your node decides only when the account of the handle sent every transaction. The one of a bundler can succeed while the calls failed: the signer alone is then asked, as for a handle without `hashes`.
- A batch the user speeds up in the wallet during the wait ends with the receipt of the new transaction. Uniswap Wallet goes on looking for the first hash, and answers that the batch is pending for good: `Tx.wait` did not end. A wait that begins after the speed-up may still not end, since your node has forgotten the first transaction. Give it a timeout.
- A batch that reverted fails with `TxReverted`, and the reason. Uniswap Wallet says it gave up on it, which was a `TxLost`.
- When something else took the nonce, the wallet has 10 seconds to name another transaction, which is then waited for. With none named, the wait fails with `TxLost`, and its new field `sameCalls` is `false`.

What a wallet sends beside the id of a batch no longer costs the id. `Tx.submit` failed with a `SignerError` when `capabilities` was in another shape, though the wallet had taken the batch. What cannot be read there is left out. So it is of `version`, `atomic` and `capabilities` in the answer of `wallet_getCallsStatus`.

A wallet that names no transaction is waited for as before.
