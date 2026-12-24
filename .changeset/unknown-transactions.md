---
"@ethect/core": minor
---

A block or a transaction no longer fails to decode when a chain has a transaction type that leaves
out the usual fields. Tempo's `0x76` holds a list of calls and has no `to`, `value` or `input`: on
that chain, `Eth.getTransactionByHash` and `Eth.getBlockByNumber(id, true)` failed with a
`CodecError`. The same goes for `0x7d`, which the Lagoon upgrade adds to the OP Stack with no
`nonce` and no `to`, and for the frame transactions of EIP-8141.

**Breaking:** on `Transaction.Unknown`, `nonce`, `to`, `gas`, `value` and `input` may be absent. On
`Transaction.Transaction` they may be `undefined` until `type` is compared with a name.

```ts
// before
const total = block.transactions.reduce((sum, transaction) => sum + transaction.value, 0n);

// after
const total = block.transactions.reduce((sum, transaction) => sum + (transaction.value ?? 0n), 0n);
```

The types with a name are as strict as before: `Transaction.Eip1559` always has all five.

`Tx.wait` follows such a transaction by its receipt alone. It no longer compares a nonce that may
not be the account's, and no longer takes two transactions that do not say what they carry for the
same one with other fees.
