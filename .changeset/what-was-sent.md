---
"@ethect/core": minor
---

A failure of `Tx.send` or `Tx.submit` says that nothing was sent. Four failures say otherwise, and each holds what was.

| Failure | What was sent | It holds |
| --- | --- | --- |
| `Tx.Reverted`, `Tx.Dropped` | is over | `receipts`. Empty: nothing was sent |
| `Tx.Partial` | is a part of the list | `sent`, `receipts`, `failedAt`, `cause` |
| `Tx.Lost` | nobody can say | `pending`, `nonce`, `receipts`, `cause` |

```ts
/** Waits until it is known how it ended, however long nobody answers. */
const settled = (pending: Tx.Pending) =>
  Tx.wait(pending).pipe(
    Effect.retry({
      while: (error) =>
        !Tx.isOutcome(error) && error._tag !== "TxLost" && error._tag !== "TransportUnknownChain",
      schedule: Schedule.spaced("5 seconds"),
    }),
  );

Tx.send(calls).pipe(
  Effect.catchTags({
    // the calls before `failedAt` went out, the others did not: `cause` says why
    TxPartial: ({ sent, failedAt }) =>
      Effect.map(settled(sent), (receipts) => ({ receipts, left: calls.slice(failedAt) })),
    // nobody answered: wait again, and sign nothing. Any other reason: a person has to look
    TxLost: (lost) =>
      lost.reason === "unanswered" && lost.pending !== undefined
        ? Effect.map(settled(lost.pending), (rest) => {
            const receipts = [...lost.receipts, ...rest];
            return { receipts, left: calls.slice(receipts.length) };
          })
        : Effect.fail(lost),
  }),
);
```

- With a key, a transaction that got no answer for two minutes gives its hash, and the wait says what became of it. When it never arrived, the signer sends the same bytes again, during the wait and before the next send. When the node refuses them for two minutes, the wait fails with `Tx.Lost`, and `cause` is the refusal.
- Only what is known to be a refusal is one. "gateway timeout" of a proxy, "request timed out" of Geth, or "502 Bad Gateway" under `-32000` is no answer: the same bytes go out again. It was taken for a refusal, and the payment could be signed twice. HTTP 401 and 403 are refusals.
- A refusal in words that nobody knows is one once the node says it again for three seconds, and does not have the transaction.
- After "nonce too low", the node is asked for the transaction for three seconds before that is believed.
- `Transport.fallback` and `Transport.weighted` never hide a lost answer behind the refusal of another node, for `eth_sendRawTransaction` and `eth_sendUserOperation`. What is not known to be a refusal moves on to the next node.
- A list of a key stops at the first transaction that got no answer, with `Tx.Partial`. It waited two minutes for each of the others.
- `Tx.Lost` has a `pending`: what the wait was given. For a batch the wallet did not answer about, it is the id that was asked for.
- A wallet that says no with the code 5000, or with "User rejected the request", is a `SignerRejected`. An error it wraps is read in its `data` too.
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

**Breaking: a wait for what a key sent can end in `Tx.Lost`.** It was waited for until its nonce was used, however long. Now two minutes of silence end it, after a reload or on another transport too, and `nonce` says where to send it again. A wait goes on while the node has the transaction, or while the signer sees the node take it. Only what a `Tx.Broadcast` of yours took has no end: give that wait a timeout.

```ts
// before: over once the nonce is used
Tx.wait(pending);
// after: a transaction that nobody has is sent again at its nonce
Tx.wait(pending).pipe(
  Effect.catchTag("TxLost", (lost) =>
    lost.nonce === undefined
      ? Effect.fail(lost)
      : Tx.send(call, { fields: { nonce: lost.nonce } }),
  ),
);
```

Under `batch: "auto"`, a list goes one by one only when its calls cannot go together: `TxUnsupported` with the reason `"atomic"`, `"upgradeRejected"` or `"gas"`. Any other reason ends the send, and nothing went out. It was tried again one by one too, and could stop half way.
