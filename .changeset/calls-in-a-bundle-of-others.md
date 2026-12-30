---
"@ethect/core": patch
---

A payment that reverted in the transaction of a bundler is no longer said to be made. The account of a wallet may be a contract, as in Coinbase Wallet: a bundler sends its calls in one transaction, which is a success whether they reverted or not.

- `Tx.send`, `Tx.sendOnce` and `Tx.wait` read what the entry point (ERC-4337) says of the account. Calls that reverted are a `Tx.Reverted`, with the error of the contract. A batch was a `Tx.Lost` until now, and one call a success.
- The receipt has the logs of that account alone. It had those of the other people in the transaction: `Withdrawal.of(base, receipt)` could give the withdrawal of somebody else.
- `Tx.preconfirmed` says the same of both.
- A key of `Tx.sendOnce` is free again after such a revert.

`Tx.wait(hash)` is as it was: of a hash alone nobody knows whose it is.
