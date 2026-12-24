---
"@ethect/core": minor
"@ethect/walletconnect": minor
---

pr: #161

The `reason` of a failure has a tag of its own, `{ _tag: "InsufficientFunds" }`, as that of an `RpcError` always had. `Effect.catchReason` works on every failure that has one.

```ts
Tx.send(call).pipe(
  Effect.catchReasons("SignerError", {
    InsufficientFunds: () => show("You do not have enough ETH to pay the network fee"),
    MissingNonce: ({ nonce }) => show(`Nothing was sent at nonce ${nonce} yet`),
  }),
);
```

[A reason has a tag too](https://ethect.dev/reference/errors/#a-reason-has-a-tag-too) lists them, with the fields a reason may carry.

**Breaking: the `reason` of `Signer.Error`, `Tx.Unsupported`, `Ens.Error` and `Transaction.Error` is an object, and no longer a string.** The compiler shows each comparison. **A reason written in a text compiles and says `[object Object]`: look for `${error.reason}`.**

```ts
// before
if (error.reason === "ChainMismatch") log(`Refused: ${error.reason}`);
// after
if (error.reason._tag === "ChainMismatch") log(`Refused: ${error.reason._tag}`);
```

**Breaking: the reasons of `Tx.Unsupported` begin with a capital:** `Atomic`, `UpgradeRejected`, `Capability`, `Gas`, `Signing` and `Simulation`. The option of `Tx.send` stays `batch: "atomic"`.

```ts
// before
error.reason === "upgradeRejected";
// after
error.reason._tag === "UpgradeRejected";
```

**Breaking: a `Signer.Error`, a `Tx.Unsupported` or an `Ens.Error` that alpha.6 wrote as JSON is not read.** `Err.schema` writes `"reason": { "_tag": "ChainMismatch" }` where it wrote `"reason": "ChainMismatch"`. Release a server and its pages together, and drop the failures you stored.
