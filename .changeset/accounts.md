---
"@ethect/core": minor
---

**A signed operation of a smart account is a `Tx.Pending`: it is stored, sent, waited for and sent again as one value.**

**What breaks**

| Before | Now |
| --- | --- |
| `UserOperation.send(entryPoint, signed)`, which gave a hash | `UserOperation.send(yield* UserOperation.pending(signed, { entryPoint, chainId }))`, which gives what `Tx.wait` takes |
| `Effect.catchTag("EstimateReverted", …)`, and `UserOperation.Reverted` | `Effect.catchTag("TxReverted", ({ reason }) => …)`: the reason is typed from the calls |
| `UserOperation.refused(error)` | `UserOperation.reasonOf(error)` |
| `Passkey.credentialSchema` | `Passkey.Credential`, the type and the schema |
| `Delegation.of(account)` | `Delegation.get(account)` |
| `Delegation.Error` | `Transaction.Error` |
| `Effect.forEach(list, Delegation.check)` | `Effect.forEach(list, (each) => Delegation.check(each))` |
| `Delegation.simple7702.encode(calls)` could not fail, and `metaMask`, `calibur`, `erc7821(…)` | It fails with `AbiError` for a call the account would not run as written |

- **`Tx.toJson` of an operation is longer,** since it holds the operation: 936 characters for a transfer, and 2,326 for a first one with a passkey, where it took 234. A cookie holds 4,096. Who reads the text can send the operation.
- **A page that is reloaded** gets `Tx.Dropped` when another operation took the nonce, where it got `Tx.Lost`.
- **`Delegation.Skipped`** has the reason `Delegate` too.
- **A `Passkey.Passkey` service of your own** needs `pick`.

```ts
const pending = yield* UserOperation.pending(signed, { entryPoint: account.entryPoint, chainId });
localStorage.setItem("deposit", Tx.toJson(pending));
yield* UserOperation.send(pending);
yield* Tx.wait(pending);
```

**New**

- **[`UserOperation.send(lost.pending)`](https://ethect.dev/reference/erc4337/user-operation/)** sends an operation that was lost again. It runs once.
- **[`Passkey.pick()`](https://ethect.dev/reference/erc4337/passkey/)** asks a person who comes back which passkey is theirs, and gives its `id`.
- **[`Delegation.check(authorization, { delegate })`](https://ethect.dev/reference/delegation/check/)** also says whether the authorization is for the contract you pay for.
- **`receipts`** in the status a signer of your own gives saves `Tx.wait` a request.

**Repaired**

- An operation could be paid twice with two bundlers in a `Transport.fallback`: the first knew nothing of what the second had, and it was called lost. Each one is asked.
- An operation in a block was called lost when the bundler had forgotten it and a read failed, or when the machine's clock changed. The chain is asked again.
- A batch of `Delegation.batching` sent beside a revoke, or after one, could say `success` with none of its calls run. They take turns, and such a batch is `Tx.Reverted`.
- A deployment in a batch was written as a payment to the zero address, and its ether was lost.
- A send that was interrupted, as by `Effect.timeout`, blocked the next ones of the account, or had them end as `Tx.Lost`.
- `Delegation.batching` sent calls one by one without a word when the node was behind. It asks again twice, and the log says why.
- On a chain without EIP-7702, such as Avalanche, or whose node cannot measure the batch, such as Scroll, `Tx.send` of several calls with `Delegation.batching` failed. It sends them one by one, and `batch: "atomic"` fails with `Tx.Unsupported`.
- The first batch on a chain takes one round trip less, and `Tx.wait` of an operation one request less.
