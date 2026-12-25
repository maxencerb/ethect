---
"@ethect/core": minor
---

**`Signer.Rejected` says when it is a change of chain that was refused**: its `chainId` is the chain the user would not go to. A signer asks the wallet to change chain by itself, before the payment. A person who refused that window got the same failure as one who refused the payment, and a page that says nothing after a no left them with nothing.

```ts
Tx.send(call).pipe(
  Effect.catchTag("SignerRejected", ({ chainId }) =>
    chainId === undefined ? Effect.succeed("") : Effect.succeed("This payment is on Base: accept the change of network"),
  ),
);
```

`Connection.switchChain` gives it too. A signer of your own compiles as it is.
