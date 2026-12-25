---
"@ethect/core": patch
---

**`records.set` leaves alone a text that is `undefined`.** It type-checked, then failed with an `AbiError` that did not name the record. A form can now give all its fields.

```ts
yield* Tx.send(records.set({ text: { url, avatar: undefined } })); // writes the url alone
```
