---
"@ethect/core": minor
---

pr: #117

A send says why it was refused, the same for a wallet and for a key, and `Tx.estimate` says what it costs before it is sent.

```ts
const { fee, maxFee } = yield* Tx.estimate(call, { from: me });

Tx.send(call).pipe(
  Effect.catchIf(
    (error) => error._tag === "SignerError" && error.reason === "InsufficientFunds",
    () => show("You do not have enough ETH to pay the network fee"),
  ),
);
```

[When a send fails](https://ethect.dev/guides/send-errors/) has a sentence to show for each reason. `Tx.estimate` works for an account that cannot pay: see [its page](https://ethect.dev/reference/tx/estimate/).

**Breaking: a refused transaction is a `Signer.Error`, and no longer an `RpcError`, with a key and with `TestSigner`.** `Signer.signTransaction` too. **The old code compiles and no longer runs: look for `catchTag("RpcError")` around a send.** What the node says in words nobody knows, and "nonce too low", stay an `RpcError`.

```ts
// before
Tx.send(call).pipe(Effect.catchTag("RpcError", (error) => show(error.message)));
// after
Tx.send(call).pipe(Effect.catchTag("SignerError", (error) => show(error.message)));
```

**Breaking: what a wallet answered may have a reason of its own, where it was `"Unknown"`.** The codes 4200, -32601 and -32004 are `"Unsupported"`, and a request that is already open is `"RequestPending"`. A refusal with the code 5000 is a `SignerRejected`, and the revert of a call is a `Tx.Reverted`.

```ts
// before
const isOpen = error.reason === "Unknown" && error.cause?._tag === "RpcError" && error.cause.code === -32002;
// after
const isOpen = error.reason === "RequestPending";
```

**Breaking: a `switch` over every `reason` of a `Signer.Error` has eight more:** `"InsufficientFunds"`, `"FeeTooLow"`, `"GasTooLow"`, `"AlreadyKnown"`, `"ReplacementUnderpriced"`, `"MissingNonce"`, `"RequestPending"` and `"Unsupported"`.

Two reasons changed. When its node is silent, a signer says `"Unknown"`, where some said `"Disconnected"`: that one asks a user to connect. An account that cannot pay is an `RpcError` `InsufficientFunds` in `Tx.simulate`, also on zkSync, where it was a revert.
