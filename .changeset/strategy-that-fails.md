---
"@ethect/core": minor
---

A strategy of `Signer.Nonces` may fail with anything, such as what a database says. A send now says whether its transaction left: when it did, it gives the pending and logs a warning. When nothing left, it fails with a `Signer.Error` that has what the strategy said as its `cause`. A strategy that failed with a `Transport.Error` made a send that had left fail as if nothing was sent. A strategy that runs `send` twice, or stops it, sends one transaction at most. See [when a strategy fails](https://ethect.dev/reference/signer/nonces/#when-a-strategy-fails).

**Breaking:** `use` of `Signer.Nonces` gives `Effect<A, unknown, …>`. `serial` and `pipelined` keep their types, as `Signer.BuiltInNonces`.

```ts
// before: a strategy had to hide what its database said, and the send ended with a defect
use: (account, chainId, send, count = 1) => withRow(account, count, send).pipe(Effect.orDie),

// after
use: (account, chainId, count, send) => withRow(account, count, send),
```
