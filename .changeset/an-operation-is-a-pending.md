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

What `Tx.submit` gives for a smart account holds its operation too, as `signed`. So one that was lost is sent again, and runs once:

```ts
const again = (lost: Tx.Lost) =>
  lost.pending === undefined
    ? Effect.fail(lost)
    : UserOperation.send(lost.pending).pipe(Effect.flatMap(Tx.wait));
```

Its text is longer for that: 936 characters for a transfer in a cookie or a URL, and 2,326 for an approval and a deposit in the first operation of a passkey, where all of them took 234. A cookie holds 4,096. Who reads the text can send the operation, so keep it as you keep a signed cheque.

A page that is reloaded is told `Tx.Dropped` when another operation took its nonce, where it was told `Tx.Lost`. The message of a `Tx.Lost` no longer sends the owner of a smart account to a wallet.
