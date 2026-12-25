---
"@ethect/core": minor
---

**Breaking:** a signed operation is a `Tx.Pending`. `UserOperation.pending` makes one, `Tx.toJson` and `Tx.fromJson` store it, `UserOperation.send` takes it, and `Tx.wait` follows it.

Before, `send` gave a hash, and you wrote the handle around it:

```ts
const id = yield* UserOperation.send(account.entryPoint, signed);
yield* Tx.wait({ _tag: "Handle", kind: "erc4337", id, from: account.address, chainId });
```

After:

```ts
const pending = yield* UserOperation.pending(signed, { entryPoint: account.entryPoint, chainId });
localStorage.setItem("deposit", Tx.toJson(pending));
yield* UserOperation.send(pending);
yield* Tx.wait(pending);
```

What `Tx.submit` gives for a smart account holds its operation too, as `signed`. So one that was lost is sent again with `UserOperation.send(error.pending)`, and runs once. And a page that is reloaded is told `Tx.Dropped` when another operation took its nonce, where it was told `Tx.Lost`. The message of a `Tx.Lost` no longer sends the owner of a smart account to a wallet.
