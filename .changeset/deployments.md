---
"@ethect/core": minor
---

pr: #121

`Deploy` makes a contract to deploy a function of its constructor's arguments, typed.

```ts
const deployVault = Deploy.fromJson(abi, bytecode);
const vault = yield* deployVault(token, 100n).pipe(Tx.send, Effect.flatMap(Deploy.deployed));
```

`Deploy.deterministic` gives it an address known before, the same on every chain. See [Deploy a contract](https://ethect.dev/guides/deploy/).

**Breaking: a deployment, a call without `to`, goes in no batch of a wallet.** It is a signature of its own, and with `batch: "atomic"` it fails with `Tx.Unsupported` `"creation"`, with `TestSigner` too, which said `"atomic"`.

```ts
// before: in one batch
Tx.send([approve, { data }], { batch: "atomic" });
// after
Tx.send([approve, deployment.pipe(Deploy.deterministic(salt))], { batch: "atomic" });
```

**Breaking:** `Tx.value(wei)` gives back the type it was given. Leave out the type arguments you wrote, as in `Tx.value(wei)<A, E, F>`.
