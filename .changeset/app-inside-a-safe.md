---
"@ethect/core": minor
---

pr: #108

An app opened inside Safe{Wallet} is connected to the Safe around it, with `SafeApp` of `@ethect/core/safe`, and says which owners have signed. See [Inside a Safe](https://ethect.dev/guides/inside-a-safe/).

**Breaking: one call of a contract account goes by `wallet_sendCalls`**, for a Safe over WalletConnect or a smart account of Ambire. `Tx.submit(call)` gives a `Tx.Handle` there. It gave a hash that no node knows. `Tx.fields` are refused there with `Tx.Unsupported` `"signing"`: leave them out.

```ts
const pending = yield* Tx.submit(call);
if (pending._tag === "Transactions") pending.hashes[0]; // before
const [receipt] = yield* Tx.wait(pending); // after: `receipt.transactionHash`
```

`Signature.verify`, `verifyMessage` and `verifyTypedData` ask the contract about the empty signature `"0x"`, which is how a Safe says that it signed on chain.
