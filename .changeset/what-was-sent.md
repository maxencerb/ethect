---
"@ethect/core": minor
---

A failure of `Tx.send` or `Tx.submit` says that nothing was sent. Four failures say otherwise, and each holds what was.

| Failure | What was sent | It holds |
| --- | --- | --- |
| `Tx.Reverted`, `Tx.Dropped` | is over | `receipts`. Empty: nothing was sent |
| `Tx.Partial` | is a part of the list | `sent`, `receipts`, `failedAt`, `cause` |
| `Tx.Lost` | nobody can say | `pending`, `receipts`, `cause` |

```ts
Tx.send(calls).pipe(
  Effect.catchTags({
    // the calls before `failedAt` went out: `cause` says why the list stopped there
    TxPartial: ({ sent }) => Tx.wait(sent),
    // the node stopped answering: wait again, and sign nothing
    TxLost: (lost) => (lost.pending ? Tx.wait(lost.pending) : Effect.fail(lost)),
  }),
);
```

- With a key, a transaction that got no answer for two minutes gives its hash, and the wait says what became of it. When it never arrived, the signer sends the same bytes again, during the wait and before the next send. When the node refuses them for two minutes, the wait fails with `Tx.Lost`, and `cause` is the refusal.
- `Tx.Lost` has a `pending`: what the wait was given.
- A list with an argument that is no value of its type fails before the first signature.
- A wallet that answers with the revert of a call fails with `Tx.Reverted`. It was a `SignerError`.

**Breaking: a node that stops answering after a send is a `Tx.Lost`, reason `"unanswered"`.** It was the `TransportError`, the `RpcError` or the `SignerError` of the wait. `Tx.wait` keeps its failures.

```ts
// before: was it sent?
Tx.send(call).pipe(Effect.catchTag("TransportError", () => show("The node did not answer")));
// after: a TransportError says that nothing was sent
Tx.send(call).pipe(
  Effect.catchTag("TransportError", () => show("Nothing was sent: try again")),
  Effect.catchTag("TxLost", (lost) => show(lost.message)),
);
```

**Breaking: a list stopped half way is a `Tx.Partial`, with a wallet too.** The user who refuses the second signature gave a `SignerRejected`. It is now the `cause`.

```ts
// before
Tx.send([approve, deposit]).pipe(Effect.catchTag("SignerRejected", () => show("You said no")));
// after: `SignerRejected` when nothing went out, `TxPartial` when the approval did
Tx.send([approve, deposit]).pipe(
  Effect.catchTag("SignerRejected", () => show("You said no")),
  Effect.catchTag("TxPartial", ({ failedAt }) => show(`Stopped before call ${failedAt}`)),
);
```

**Breaking: a wallet that did not clearly refuse to send is a `Tx.Lost`.** It was a `SignerError`, `"Unknown"`, `"Disconnected"` or `"AlreadyKnown"`, which is now the `cause`. `Tx.submit` fails with `Tx.Lost` too, and so may the `submit` of a `Sender`.

```ts
// before
const maybeSent = error._tag === "SignerError" && ["Unknown", "Disconnected"].includes(error.reason);
// after
const maybeSent = error._tag === "TxLost";
```

**Breaking: `Tx.Partial` has `receipts` and `cause`, and builds its `message`.** Also to read one that was written as JSON.

```ts
// before
new Tx.Partial({ sent, failedAt: 1, message: error.message });
// after
new Tx.Partial({ sent, receipts: [], failedAt: 1, cause: error });
```

Under `batch: "auto"`, a list goes one by one only when its calls cannot go together: `TxUnsupported` with the reason `"atomic"`, `"upgradeRejected"` or `"gas"`. Any other reason ends the send, and nothing went out. It was tried again one by one too, and could stop half way.
