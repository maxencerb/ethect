---
"@ethect/core": minor
---

A failed wait says whether to sign again, wait again, or look in the wallet. Before, a transaction the node had not heard of failed with `TxDropped`, which means that it is over. It could still be mined, and a person who signed again deposited twice.

| The wait fails with | It says | Then |
| --- | --- | --- |
| `Tx.Reverted`, `Tx.Dropped` | it is over. `Tx.isOutcome` is `true` | sign again, if it is still wanted |
| `Tx.Lost`, new | nobody knows. It may still be mined | look in the wallet before you sign again |
| `Transport.Error`, `Signer.Error` | nobody answered | wait again |

- `Tx.wait` finds what took the nonce of a transaction when that happened before the wait began. The same call with other fees gives its receipt, another call is a `Tx.Dropped` with `replacedBy`. It looks for the block with `eth_getTransactionCount(account, block)`.
- `Tx.submit` through a wallet reads the transaction once from the node, for two seconds at most, and keeps its nonce and what it carries in the `Tx.Transactions` it gives. A wait after a reload finds what replaced it. When the node does not have it yet, nothing is kept.
- `Tx.Transactions` has `calls`, what each transaction carries: `to`, `data` and `value`. The type is `Tx.Carried`.
- A transaction the node had and then forgot no longer keeps a wait going for ever: it ends with `Tx.Lost`. What a local key sent is waited for until its nonce is used, since it may have gone to a private relay.

**Breaking.** `Tx.Lost` is in `Tx.Failure` and in what `Tx.wait` fails with. These were a `TxDropped` and are now a `TxLost`: a hash the node does not know, and a nonce whose taker was not found or does not say what it carries.

```ts
// before
const text = Match.valueTags(error, {
  TxDropped: () => "It is gone: sign again",
  // …
});

// after
const text = Match.valueTags(error, {
  TxDropped: () => "It will not be mined: sign again",
  TxLost: () => "Look in your wallet before you sign again",
  // …
});
```

**Breaking.** `Tx.Dropped` has a `reason`: `"replaced"`, `"cancelled"` or `"abandoned"`. It is required, also to read one that was written as JSON.

```ts
// before
new Tx.Dropped({ transaction, replacedBy, receipts: [] });
// after
new Tx.Dropped({ reason: "replaced", transaction, replacedBy, receipts: [] });
```

**Breaking.** A wallet that does not know a batch fails the wait with `TxLost`. The `SignerError` is its `cause`. A wallet with no `wallet_getCallsStatus` (-32601, -32004 or 4200), and a handle no wallet gives, are the same: the `reason` of their `SignerError` was `"Unknown"` and is `"UnknownBatch"`.

```ts
// before
const unknown = error._tag === "SignerError" && error.reason === "UnknownBatch";
// after
const unknown = error._tag === "TxLost" && error.reason === "unknownBatch";
```

**Breaking.** A transaction sent again with more fees by a local key is the same call: a wait on the first one gives the receipt of the second. It failed with `TxDropped`.

```ts
// before
const hash = yield* Tx.wait(first).pipe(
  Effect.map(([receipt]) => receipt?.transactionHash),
  Effect.catchTag("TxDropped", (error) => Effect.succeed(error.replacedBy)),
);
// after
const [receipt] = yield* Tx.wait(first);
const hash = receipt?.transactionHash;
```

**Breaking.** What a wallet sent holds a `bigint`, in `calls`: `JSON.stringify` throws on it, as it did on what a local key sent.

```ts
// before
localStorage.setItem("transfer", JSON.stringify(pending));
// after
localStorage.setItem("transfer", Tx.toJson(pending));
```

`Tx.fromJson` still reads what either wrote.
