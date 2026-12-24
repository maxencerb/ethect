---
"@ethect/core": minor
---

pr: #150

**Breaking for a `Signer.Sender` or a strategy of nonces you wrote.** Nothing changes for `Signer.privateKey` and `Signer.wallet`. The page of [`Signer.make`](https://ethect.dev/reference/signer/make/) has the whole service.

- `replace` is a new member. A sender that does not choose its nonces refuses:

```ts
const replace: Signer.Sender["Service"]["replace"] = () =>
  Effect.fail(new Tx.Unsupported({ reason: { _tag: "Replacement" }, message: "Do it in the service" }));
```

- `submit` may be given a `delegate`, and an `authorizationList` or a `sidecar` in its `fields`. Refuse with `Tx.Unsupported` `Signing` what you do not send: ignored, the calls go out without it. `submit` may fail with `Tx.Lost`.
- `status` says `"dropped"` only when a chain proves that the calls will never be made, since the user is told to sign again. When you gave up, fail:

```ts
// before
Effect.succeed({ _tag: "dropped" });
// after
Effect.fail(new Signer.Error({ reason: { _tag: "UnknownBatch" }, message: "The service gave up on it" }));
```

- `status` `"reverted"` takes two new fields: `call`, the index of the call that reverted, and `data`, what it reverted with. Give one when the transactions themselves are a success, or the wait ends in `Tx.Lost`. With no hash it is asked again, then fails with a `SignerError`: it was a `TxReverted`.
- `Signer.Nonces.use` has a fourth argument, `count`: 2 when the account delegates in the transaction.

```ts
// before
use: (account, chainId, send) => withRow(account, chainId, send),
// after: the row moves on by `count`
use: (account, chainId, send, count = 1) => withRow(account, chainId, count, send),
```

`TestSigner` follows the same rule: the `status` of a batch whose transaction the node lost fails with `UnknownBatch`, where it said `"dropped"`. `call` of `Signer.Estimate.Reverted` may be `undefined`.
