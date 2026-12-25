---
"@ethect/core": minor
---

**`Ens.canWrite` says whether an account may change the records of a name, before a button is shown.** It was found out by sending, or by a simulation of a call made up for the purpose.

```ts
const editable = yield* Ens.canWrite("alice.eth", account); // true or false
```

- The resolver is asked, with an `eth_call` from the account. An account that the owner approved is `true`, and so is the owner of a wrapped name.
- `false` for a name with no resolver, or whose records are kept outside the chain. Also for a name under another whose parent has a resolver that does not answer for it: a record written there is read by nobody. On ENSv2, `true` means every text record and the address.
- The service `Ens.Ens` has a new function, `canWrite`. A test that gives its own service adds it: `canWrite: () => Effect.succeed(false)`.
