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

Two uses compile as before and now mean something else. `to` is `undefined` when the type has no
single target, and a value that is absent is written as `undefined`:

```ts
// before: null was a contract creation
const target = transaction.to ?? "a new contract";
const line = `${transaction.value} wei`;

// after
const target =
  transaction.to === undefined ? "several calls" : (transaction.to ?? "a new contract");
const line = `${transaction.value ?? 0n} wei`;
```

The types with a name are as strict as before: `Transaction.Eip1559` always has all five.

`Txpool.content` reads a pool whatever is in it. Anyone can send a node a transaction whose nonce is
2^60: it is never mined, it stays in the pool, and one of them made the whole answer fail to decode.
Such a nonce reads as the nearest `number`.

`Tx.wait` follows such a transaction by its receipt alone. It no longer compares a nonce that may
not be the account's, and no longer takes two transactions that do not say what they carry for the
same one with other fees. A nonce said by its signer does not change that.

`Tx.wait` gives a transaction two minutes from when the node last had it, its receipt included. After
a reorg that took a transaction back, a wait that had gone on for longer failed with `TxDropped` three
heads later.
