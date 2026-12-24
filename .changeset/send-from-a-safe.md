---
"@ethect/core": minor
---

A program sends from a Safe with the `Tx.submit` it has. `Safe.signer` signs as one of the owners, and leaves the transaction to the others in the queue of Safe{Wallet}.

```ts
import { Safe, SafeQueue } from "@ethect/core/safe";

const Treasury = Safe.signer(TREASURY).pipe(
  Layer.provide(Signer.privateKey(owner)), // one of its owners: a key, or the connected wallet
  Layer.provideMerge(SafeQueue.layer({ apiKey })), // where the others find it
);

const pending = yield* Tx.submit([usdc.transfer(alice, 2_000_000_000n), usdc.transfer(bob, 1_500_000_000n)]);
yield* Tx.wait(pending); // the receipt, whoever executes it, and whenever
```

- **One transaction, whatever the number of calls.** When one signature is enough, the owner sends it at once. `Safe.submitted(pending)` gives its hash, and the hash the owners sign.
- **It goes after the transactions that wait.** `Tx.fields({ nonce })` takes the place of one of them.
- **A submit that fails has proposed nothing.** When the answer of the queue was lost, it gives the handle, and `Safe.status` says `Missing` if the transaction did not arrive: the same calls at the same nonce are the same transaction, which runs once.
- **"Replaced" is proven**, from the count of the executions of the Safe. A node that is late never has a program pay twice.
- **The hash an owner signs is computed from the calls**, and is never the one of the service. A service that names another one is refused before the key signs.
- `Safe.waiting` lists what the owners still have to sign. `Safe.describe` says what each transaction does, with the contracts the program knows, and what it pays: a refund to whoever executes it has a line of its own. `Safe.sign` refuses a refund, unless `{ refund: true }` says that it is expected. `Safe.sign`, `Safe.propose` and `Safe.execute` are the steps of a second owner, and an owner who sends a transaction approves it with `{ approve: true }` alone.
- `Safe.status` and `Safe.changes` say who has signed, and the transaction once there is one. They find an execution on the node, whoever sent it.
- `Safe.prepare`, `Safe.rejection`, `Safe.nextNonce`, `Safe.hash` and `Safe.typedData` are for a program that does it step by step. `Safe.toJson` and `Safe.fromJson` pass a transaction from one owner to the next with no service, and `SafeQueue.memory` is a queue in the program.
- `Safe.proposer` is for an owner that only signs, such as a key in a KMS.
- `Safe.info` reads a Safe, `Safe.Contract` has its functions and its events, and `Safe.predict` and `Safe.deploy` make a new one, at an address known before.
- `Safe.messageTypedData` and `Safe.pack` make the signature of a Safe from those of several owners.
- `Safe.Error` and `SafeQueue.Error` are its failures. `Err.schema` has a Schema for both.

Safes of version 1.3.0, 1.4.1 and 1.5.0 work, on the contracts Safe publishes. The queue has not been tried with Safe's live service yet.

`Tx.send` sends a list one by one for three reasons alone, `"atomic"`, `"upgradeRejected"` and `"gas"`. Any other refusal ends the send, and nothing went out: a list with a deployment, or with a field its signer never takes, went out by half.
