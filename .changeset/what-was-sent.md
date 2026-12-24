---
"@ethect/core": minor
---

pr: #141

A failed send or wait says whether to sign again, to wait, or to look in the wallet. Before, a payment could be signed twice.

| It fails with | It says | Then |
| --- | --- | --- |
| `Tx.Reverted`, `Tx.Dropped` | it is over | sign again what `receipts` does not show as a success |
| `Tx.Partial` | the calls before `failedAt` went out. `cause` says why the others did not | wait for `sent` |
| `Tx.Lost`, new | nobody knows: it may still be mined | look before you sign again |
| any other failure, of a send | nothing was sent | try again |
| any other failure, of a wait | nobody answered | wait again |

[When a send fails](https://ethect.dev/guides/send-errors/) has the code, and [Failures](https://ethect.dev/reference/tx/failures/) each reason. See #127 too.

**Breaking: `Tx.Lost` takes the place of several failures**, of `Tx.send`, `Tx.submit` and `Tx.wait`. It is in `Tx.Failure`, so a match over every tag needs a case for `TxLost`.

| What happened | It was |
| --- | --- |
| the node stops answering after the send | `TransportError`, `RpcError` or `SignerError` |
| the wallet did not clearly refuse to send | `SignerError` `"Unknown"` or `"Disconnected"` |
| the node does not know the hash, or cannot say what took the nonce | `TxDropped` |
| the wallet does not know the batch, or gave up on it | `SignerError` `"UnknownBatch"` or `"Unknown"`, or `TxDropped` |

```ts
// before
const maybeSent = error._tag === "SignerError" && error.reason === "Unknown";
// after
const maybeSent = error._tag === "TxLost";
```

**Breaking: a list stopped half way is a `Tx.Partial`, with a wallet too.** The user who refused the second signature gave a `SignerRejected`: it is now the `cause`.

```ts
// before
Effect.catchTag("SignerRejected", () => show("You said no"));
// after: `SignerRejected` when nothing went out
Effect.catchTags({
  SignerRejected: () => show("You said no"),
  TxPartial: ({ failedAt }) => show(`Stopped before call ${failedAt}`),
});
```

**Breaking: two failures have new required fields**, also to read one stored as JSON.

```ts
// before
new Tx.Partial({ sent, failedAt: 1, message });
new Tx.Dropped({ transaction, replacedBy, receipts: [] });
// after
new Tx.Partial({ sent, failedAt: 1, receipts: [], cause: error });
new Tx.Dropped({ transaction, replacedBy, receipts: [], reason: "replaced" }); // or "cancelled"
```

**Breaking: the same call sent again with other fees is the same call.** `Tx.wait` of the first transaction gives the receipt of the second. It failed with `TxDropped`, and `replacedBy` had the hash.

**Breaking: a list goes one by one for three reasons alone:** `TxUnsupported` `"atomic"`, `"upgradeRejected"` and `"gas"`. Any other refusal ends the send and nothing goes out, where a list could go out by half.

**A wait takes longer to give up.** It ends once every transaction is over or lost, and not at the first failure. What a key sent is lost after two minutes in which no node has it.
