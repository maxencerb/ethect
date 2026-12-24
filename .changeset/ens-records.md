---
"@ethect/core": minor
---

**Write an ENS record: `Ens.records`.** It finds the resolver of a name, and gives the calls that write its text records and its address, for `Tx.send`. The same lines write on a resolver of ENSv1 and on one of ENSv2, which take a name differently.

```ts
const records = yield* Ens.records("alice.eth");
yield* Tx.send([
  records.setText("url", "https://alice.example"),
  records.setAddress(yield* Signer.address),
]);
```

- `Ens.resolver(name)` gives the resolver of a name and how it takes a record. For a name of ENSv1 it is the resolver that keeps the records, not the relay ENSv2 puts before it.
- `Ens.normalize(name)` gives the one spelling of a name, and `Ens.namehash(name)` its node, normalised first.
- A name that is 64 hex digits, with `0x` or without it, fails with `"InvalidName"` in every function that takes a name. It may be a private key, and a name is sent to the node as it is written. `<64 digits>.eth` is still a name.
- `Ens.EACUnauthorizedAccountRoles` is the `reason` of the `TxReverted` when a resolver of ENSv2 refuses the account. One of ENSv1 gives no reason.

**Break.** `Ens.Ens` has a fifth member, `resolver`. A service written by hand, in a test, gives it too:

```ts
// before
Layer.succeed(Ens.Ens)({ address, name, text, avatar });

// after
Layer.succeed(Ens.Ens)({ address, name, text, avatar, resolver: () => Effect.succeedNone });
```
