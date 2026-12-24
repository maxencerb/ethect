---
"@ethect/core": minor
---

A failed wait says whether to sign again, wait again, or look in the wallet. Before, a transaction the node had not heard of failed with `TxDropped`, which means that it is over. It could still be mined, and a person who signed again deposited twice. Now a wait says that something is over only when the chain proves it.

| The wait fails with | It says | Then |
| --- | --- | --- |
| `Tx.Reverted`, `Tx.Dropped` | it is over. `Tx.isOutcome`, new, is `true` | sign again only what `receipts` does not show as a success |
| `Tx.Lost`, new | nobody knows. It may still be mined | look in the wallet before you sign again |
| `Transport.Error`, `Signer.Error` | nobody answered | wait again |

- `Tx.wait` finds what took the nonce of a transaction, also when that happened before the wait began. The same call with other fees gives its receipt, another call is a `Tx.Dropped` with `replacedBy`. It looks for the block with `eth_getTransactionCount(account, block)`.
- `Tx.Dropped` comes once what took the nonce is as deep as `confirmations`.
- A wait judges once every transaction is over or lost, with all the receipts. One that is lost comes first, then one that reverted, then one that was dropped. Before, the first failure ended the wait while another transaction was still on its way.
- Before it says that something is over, a wait checks that the chain has the block of each receipt. After a reorg, or with a node left behind on the old fork, it goes on. That is one `eth_getBlockByNumber` for a wait that fails so, and nothing for a success.
- `Tx.Transactions` has `contents`: what each transaction does, as one hash. A local key says it.
- A transaction the node had and then forgot no longer keeps a wait going for ever: it ends with `Tx.Lost`, two minutes and three blocks after the node first says so. What a local key sent is waited for until its nonce is used, since it may have gone to a private relay.
- A wait no longer hangs on a chain that makes a block only for a transaction: a signer is asked again after 4 seconds without a block, a node after 15.
- A transaction whose block the node has, without the receipt, fails the wait with a `TransportError` after a minute.
- A signer that cannot say where a batch stands is asked for a minute, and three times at least. It was three blocks, less than a second on some chains.
- One question several waits ask at once, such as the chain id, is answered to all of them even when the first is interrupted as it asks. The others could wait for ever.

**Breaking.** `Tx.Lost` is in `Tx.Failure` and in what `Tx.wait` fails with. These were a `TxDropped` and are now a `TxLost`: a hash the node does not know, a nonce whose taker was not found or does not say what it carries, and a batch the wallet gave up on.

**Breaking.** A signer that says `"reverted"` of transactions that are all a success, with neither `call` nor `data`, was a `TxReverted` and is now a `TxLost`, reason `"unknownBatch"`, with the receipts. A signer of your own that read the revert on the chain gives one of the two.

```ts
// before
const status = () => Effect.succeed({ _tag: "reverted" as const, hashes });
// after
const status = () => Effect.succeed({ _tag: "reverted" as const, hashes, data: "0x" as const });
```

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

**Breaking.** `Tx.Dropped` has a `reason`: `"replaced"` or `"cancelled"`. It is required, also to read one that was written as JSON.

```ts
// before
new Tx.Dropped({ transaction, replacedBy, receipts: [] });
// after
new Tx.Dropped({ reason: "replaced", transaction, replacedBy, receipts: [] });
```

**Breaking.** A wallet that does not know a batch fails the wait with `TxLost`. The `SignerError` is its `cause`. These say the same, where the `reason` of the `SignerError` was `"Unknown"` or the status was `"dropped"` or `"reverted"`: a wallet with no `wallet_getCallsStatus` (-32601, -32004 or 4200), one that answers -32602, one that gives a status from 400 to 499, or from 500 to 699 with no receipt, and a handle no wallet gives.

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

**Breaking for a signer of your own.** `Sender.status` says `"dropped"` only when a chain proves that the calls will never be made: the user is told to sign again. One that gave up fails instead. A status that is `"reverted"` with no hash is asked for again, and ends with a `SignerError`: it was a `TxReverted`.

```ts
// before
const status = () => Effect.succeed({ _tag: "dropped" as const });
// after
const status = () =>
  Effect.fail(new Signer.Error({ reason: "UnknownBatch", message: "The service gave up on it" }));
```

**Breaking.** `TestSigner` says so too of a batch whose transaction the node no longer knows: its `status` was `"dropped"`, and fails with `SignerError` `"UnknownBatch"`.
