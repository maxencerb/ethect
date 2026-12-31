---
"@ethect/core": patch
---

`Siwe.make`, `Siwe.signIn` and `Siwe.connect` write a `statement` or a `requestId` that is empty, as EIP-4361 has it. They left it out, and a server that expected the statement `""` refused the sign-in. The text changes for a program that gives `""`: leave the field out to have none.

```ts
statement: form.statement; // before: "" was no statement
statement: form.statement || undefined; // after: the same
```
