---
"@ethect/core": minor
---

A send with `Tx.delegate`, `Delegation.set` or `Delegation.revoke` asks the signer first whether its account can take the code of a contract. A `Signer.Sender` of a program that passed over the delegation sent the transaction without it: `Delegation.revoke` then ended with a receipt while the account still ran its contract. It now fails with `Tx.Unsupported`, and the signer is asked for nothing. The signers of the library say why as before, and now before they ask a node or a key. `Delegation.batching` asks too, and sends one by one when the answer is no. See [a Sender of your own](https://ethect.dev/reference/signer/#a-sender-of-your-own).

**Breaking:** a `Signer.Sender` of your own that reads `delegate` in `submit` has one line more. The signers of the library, `Signer.all` and `Signer.connected` have it already.

```ts
// before: nobody knew whether `submit` reads `delegate`
const sender = Signer.Sender.of({ ...others, submit });

// after
const sender = Signer.Sender.of({
  ...others,
  submit,
  delegates: () => Effect.succeed(true),
});
```
