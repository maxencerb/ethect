---
"@ethect/core": patch
---

A Safe signs and spends no nonce for nothing.

- `Safe.sign` fails with the reason `Nonce` when the Safe has used the nonce of the transaction. The
  owner was asked before to sign a payment that could never run.
- `Safe.execute` runs a transaction with a `safeTxGas` or a refund before it sends it. When its calls
  would fail inside, it fails with `Tx.Reverted`, names the call, and sends nothing. The transaction
  succeeded before, used the nonce, and did nothing.
