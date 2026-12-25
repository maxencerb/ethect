---
"@ethect/core": minor
---

**Several records of a name are written in one transaction, with `records.set`.** With a key, two records were two transactions, and with most wallets two prompts: the first could land without the second.

```ts
const records = yield* Ens.records("alice.eth");

// before: two transactions
yield* Tx.send([records.setText("url", url), records.setText("avatar", avatar)]);

// after: one, that writes both or none
yield* Tx.send(records.set({ text: { url, avatar } }));
```

- `address` writes the address of the name beside its text records: `records.set({ address, text })`.
- It gives a list. A resolver from before 2020 has no way to take several records at once, and the list then has a call for each.
- `Ens.Resolver` has a new field, `multicall`, that says which of the two it is. A test that gives its own `Ens.Ens` service adds it to what `resolver` answers.
